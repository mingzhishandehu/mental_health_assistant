/**
 * 开发期验证脚本：端到端跑一次真实对话，看 AI 有没有真的用上知识库。
 *
 * 跑法（在 ai-server 目录下）：
 *   npx tsx scripts/rag-chat-preview.ts                    带 RAG
 *   RAG_ENABLED=false npx tsx scripts/rag-chat-preview.ts  对照组：关掉 RAG
 * 两次输出对比一下，就能看出知识库到底有没有起作用。
 *
 * 注意：这个脚本会真的调用对话模型（消耗额度），且需要 AI_ENABLED=true。
 */
import { config } from '../src/config.js'
import { pool } from '../src/db.js'
import { streamChat, type ChatMessage } from '../src/services/aiService.js'

// 支持 --no-rag 做对照组：直接改运行时配置。
// 配置从 config.ts 读取；部署时进程环境变量优先于本地 .env。
if (process.argv.includes('--no-rag')) config.rag.enabled = false

/** 一段真实的多轮对话，最后一句是省略句 */
const HISTORY: ChatMessage[] = [
  { role: 'user', content: '我最近失眠很严重，躺下就胡思乱想' },
  { role: 'assistant', content: '听起来这段时间很难熬。能和我说说，是从什么时候开始的吗？' },
  { role: 'user', content: '从上个月换了工作以后就开始了' },
  { role: 'assistant', content: '换工作带来的压力确实会影响到睡眠。' },
]

const QUESTION = '那它怎么办呢'

if (!config.ai.enabled || !config.ai.apiKey) {
  console.error('需要 AI_ENABLED=true 并配置 AI_API_KEY（模拟回复不会读上下文，测不出 RAG 效果）')
  process.exit(1)
}

const PREVIEW_USER_ID = 1

try {
  console.log(`\n对话模型: ${config.ai.model}`)
  console.log(`RAG: ${config.rag.enabled ? '已开启' : '已关闭（对照组）'}`)
  console.log(`用户: ${QUESTION}\n`)
  process.stdout.write('助手: ')

  let answer = ''
  // 第三个参数是 userId —— 长期记忆按用户存，这个脚本是测 RAG 的，
  // 借用管理员账号（跑完会把它的记忆清掉，不留痕）
  for await (const fragment of streamChat('preview-conversation', QUESTION, PREVIEW_USER_ID, HISTORY)) {
    answer += fragment
    process.stdout.write(fragment)
  }

  console.log(`\n\n（回答共 ${answer.length} 字）\n`)
} finally {
  // 这一轮会顺带写入长期记忆，清掉；连接池不关的话进程也不会退出
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [PREVIEW_USER_ID])
  await pool.end()
}
