/**
 * 开发期验证脚本：模型会不会在合适的时机用上这些工具。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/tools-chat-preview.ts
 *
 * 工具层已经单独验证过了（tools-preview.ts），这里只测一件事：
 * **模型看到工具说明后，能不能判断出该在什么时候调**。
 * 所以看日志里的 [tool] 行，以及回答里有没有用上真实数据。
 *
 * 会真的调用模型，消耗额度。用 user_id=1，跑完清理记忆。
 */
import { pool } from '../src/db.js'
import { streamChat } from '../src/services/aiService.js'

const USER_ID = 1

/** 每一问都对应一个明确的工具，看它挑不挑得对 */
const QUESTIONS = [
  { expect: 'get_current_time', question: '今天几号？是星期几？' },
  { expect: 'get_weather', question: '北京今天天气怎么样？适合出门散步吗？' },
  { expect: 'calculate', question: '我一个月生活费 1500，打算存下两成，能存多少？' },
  // 这一问是"不该调工具"的对照：上下文里就有答案，不需要任何工具
  { expect: '（不该调任何工具）', question: '嗯，我就是有点累。' },
]

try {
  for (const [index, item] of QUESTIONS.entries()) {
    process.stdout.write(`\n【预期调用 ${item.expect}】\n用户: ${item.question}\n助手: `)
    for await (const fragment of streamChat(`tools-chat-${index}`, item.question, USER_ID)) {
      process.stdout.write(fragment)
    }
    console.log('')
  }
  console.log('\n（回看上面日志里的 [tool] 行，对比每一问的"预期调用"）')
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [USER_ID])
  await pool.end()
}
