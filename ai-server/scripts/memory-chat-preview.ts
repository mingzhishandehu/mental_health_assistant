/**
 * 开发期验证脚本：记忆接入对话后，端到端是否真的生效。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/memory-chat-preview.ts
 *
 * 验证两件事：
 *   ① 说完话之后库里真的多出了记忆（写入接线通了）
 *   ② **换个新会话**再聊，还能读到之前记下的东西（读取接线通了）
 * 第二条才是重点 —— 长期记忆的意义就是跨会话，同一个会话里靠上下文也记得住。
 *
 * 注意：会真的调用对话模型和记忆模型，消耗额度。
 * 跑完会清掉 user_id=1 的记忆，不留测试数据。
 */
import { pool } from '../src/db.js'
import { listAll } from '../src/memory/store.js'
import { streamChat } from '../src/services/aiService.js'

const USER_ID = 1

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
  // 从干净状态开始
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [USER_ID])

  console.log('=== 第 1 轮：告诉它一件事（会话 A）===')
  await say('preview-session-a', '我打算考研，目标是本校，现在大三')

  // 记忆写入是 fire-and-forget 的，要给它时间跑完（捕获 + 归纳两次模型调用）
  console.log('\n等待后台记忆写入（捕获 + 归纳是异步的，最多 20 秒）...')
  await new Promise((resolve) => setTimeout(resolve, 20000))

  const afterFirst = await listAll(USER_ID)
  console.log(`\n库里现在有 ${afterFirst.length} 条记忆：`)
  for (const row of afterFirst) {
    const track = row.track === 'episodic' ? '事件' : '认知'
    const kind = row.assertion === 'fact' ? '事实' : '感受'
    console.log(`  #${row.id} [${track}|${kind}] ${row.content}`)
  }
  console.log(
    afterFirst.length > 0
      ? '  → 写入接线生效'
      : '  → 一条都没写进去 ← 要查（先看上面有没有 [memory] 的告警）',
  )

  console.log('\n=== 第 2 轮：换个新会话再聊（模拟过几天回来）===')
  const reply = await say('preview-session-b', '我最近有点迷茫，不知道该怎么办')

  console.log('\n=== 检查 ===')
  console.log('  上面日志里如果有「[memory] 注入既有记忆 N 字」，说明读取接线通了 —— 这个最准')
  console.log(
    `  回复里主动提到考研/大三: ${/考研|大三/.test(reply) ? '提到了' : '没提到（不一定是没读到，也可能是它觉得当下不该提）'}`,
  )
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [USER_ID])
  await pool.end()
}
