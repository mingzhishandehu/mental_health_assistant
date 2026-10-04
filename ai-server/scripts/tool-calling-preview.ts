/**
 * 开发期验证脚本：tool calling 端到端。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/tool-calling-preview.ts
 *
 * 分两层验证，因为这两层的确定性完全不同：
 *   ① 工具层 —— 直接执行工具，看返回对不对。**确定性**，跑一次就该对一次
 *   ② 端到端 —— 看模型会不会在合适的时机**主动**调用它。**概率性**，
 *      模型可能直接凭上下文回答（那也合理），所以这里只如实记录它做了什么
 *
 * 会真的调用模型，消耗额度。用 user_id=1，跑完清理。
 */
import { config } from '../src/config.js'
import { pool } from '../src/db.js'
import { listAll } from '../src/memory/store.js'
import { streamChat } from '../src/services/aiService.js'
import { executeTool, toolDefinitions } from '../src/tools/registry.js'

const USER_ID = 1
const CONTEXT = { userId: USER_ID, conversationId: 'tool-preview' }

async function say(conversationId: string, message: string): Promise<string> {
  process.stdout.write(`\n用户[${conversationId}]: ${message}\n助手: `)
  let reply = ''
  for await (const fragment of streamChat(conversationId, message, USER_ID)) {
    reply += fragment
    process.stdout.write(fragment)
  }
  console.log('')
  return reply
}

try {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [USER_ID])

  // ---------- ① 工具层：确定性验证 ----------
  console.log('=== ① 注册了哪些工具 ===')
  for (const definition of toolDefinitions() ?? []) {
    console.log(`\n  ${definition.function.name}`)
    console.log(`    参数: ${JSON.stringify(definition.function.parameters.properties)}`)
    console.log(`    说明: ${definition.function.description}`)
  }

  console.log('\n=== ① 工具层：库里没数据时 ===')
  console.log(`  → ${await executeTool('recall_user_memory', '{}', CONTEXT)}`)

  console.log('\n=== ① 工具层：调用不存在的工具 / 参数不合法 ===')
  console.log(`  → ${await executeTool('no_such_tool', '{}', CONTEXT)}`)
  console.log(`  → ${await executeTool('recall_user_memory', '{坏掉的json', CONTEXT)}`)
  console.log(`  → ${await executeTool('recall_user_memory', '{"category":"不存在的类"}', CONTEXT)}`)

  // ---------- 先造点记忆 ----------
  console.log('\n=== ② 先聊一轮，让它记点东西 ===')
  await say('tool-preview-a', '我叫小明，最近一直在准备考研，压力挺大的')

  console.log('\n等待后台记忆写入（异步，最多 20 秒）...')
  await new Promise((resolve) => setTimeout(resolve, 20000))

  const memories = await listAll(USER_ID)
  console.log(`\n库里写入了 ${memories.length} 条：`)
  for (const row of memories) {
    console.log(`  #${row.id} [${row.track}|${row.assertion}] ${row.content}`)
  }

  // ---------- ① 再看一次工具（有数据了）----------
  console.log('\n=== ① 工具层：有数据时 ===')
  const filled = await executeTool('recall_user_memory', '{}', CONTEXT)
  console.log(`  返回 ${filled.length} 字：`)
  console.log(
    filled
      .split('\n')
      .map((line) => `    ${line}`)
      .join('\n'),
  )

  // ---------- ③ 端到端：新会话里追问既往信息 ----------
  console.log('\n=== ③ 第一遍：正常情况（记忆会自动注入）===')
  const withInjection = await say('tool-preview-b', '你还记得我叫什么吗？我之前是不是提过在准备什么考试？')
  console.log(
    '  → 这一遍日志里没有工具调用很正常：信息已经自动注入进上下文了，模型没理由再查一次。' +
    '所以**这一遍测的其实不是 tool calling**。',
  )

  // ---------- ④ 逼出工具调用 ----------
  // 关掉记忆的**自动注入**（工具本身不受影响，它直接查库），
  // 让上下文里没有答案，模型只能自己去查。
  //
  // 这不是为了造一个好听的 demo —— 它对应的正是工具的真实价值场景：
  // 记忆多了以后，自动注入只带得下 600 字，用户问的那条很可能不在里面。
  console.log('\n=== ④ 第二遍：关掉自动注入，逼它必须调工具 ===')
  config.memory.enabled = false
  const reply = await say('tool-preview-c', '你还记得我叫什么吗？我之前是不是提过在准备什么考试？')

  // 注：早先这里还有一段"换更强的模型对照"，因为小模型在长提示词下不调工具。
  // 现在对话模型已经是 DeepSeek，不再需要对比，去掉了。

  console.log('\n=== 检查 ===')
  console.log('  上面两遍如果有「[tool] 调用 recall_user_memory(...) → 返回 N 字」，说明模型主动调了工具')
  console.log(
    `  第一遍提到名字/考试: ${/小明|考研/.test(withInjection) ? '提到了' : '没提到'}`,
  )
  console.log(
    `  回复里出现了名字/考试: ${/小明|考研/.test(reply) ? '出现了（信息用上了）' : '没出现'}`,
  )
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [USER_ID])
  await pool.end()
}
