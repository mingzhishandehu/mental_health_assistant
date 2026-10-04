/**
 * 开发期验证脚本：捕获质量 —— 该记的记了没有，不该记的忍住了没有。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/memory-write-preview.ts
 *
 * 和 memory-v2-preview.ts 的分工：
 *   这个测「判得准不准」—— 该不该记、分数落在哪一档、主客观有没有分清
 *   那个测「时间线对不对」—— 双轨、演化链、跨月回溯
 *
 * 用不存在的 user_id = 999 测试，跑完清理，不碰真实用户的记忆。
 */
import { pool } from '../src/db.js'
import { captureEvents } from '../src/memory/capture.js'
import { listAll, saveEvents } from '../src/memory/store.js'

const TEST_USER_ID = 999

const CASES = [
  { label: '该记 · 长期目标', message: '我打算考研，目标是本校，现在大三' },
  { label: '该记 · 持续的困扰', message: '我一直睡不好，躺下就止不住地想事情，已经好几个月了' },
  { label: '该记 · 重要的人', message: '我妈总说我不够努力，每次打电话都不欢而散' },
  { label: '不该记 · 一次性情绪', message: '今天有点累' },
  { label: '不该记 · 只是在提问', message: '你能给我一些建议吗' },
]

try {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])

  for (const item of CASES) {
    console.log(`\n【${item.label}】"${item.message}"`)

    // 捕获、分类、打分是一次调用产出的
    const events = await captureEvents({ userMessage: item.message })

    if (events.length === 0) {
      console.log('  → 没有值得长期记住的内容')
      continue
    }

    for (const event of events) {
      const kind = event.assertion === 'fact' ? '事实' : '感受'
      const when = event.occurredHint
        ? `${event.occurredHint}${event.occurredAt ? `（→${event.occurredAt}）` : ''}`
        : '未提及时间'
      console.log(`  → [${event.category}|${kind}] 重要性 ${event.score.toFixed(2)} | 时间：${when}`)
      console.log(`      ${event.content}`)
    }

    const saved = await saveEvents({ userId: TEST_USER_ID, events, conversationId: 'preview' })
    console.log(`  落库: 新增 ${saved.inserted} / 合并 ${saved.merged} / 丢弃 ${saved.skipped}`)
  }

  console.log('\n=== 库里最终有什么 ===')
  const rows = await listAll(TEST_USER_ID)
  for (const row of rows) {
    const track = row.track === 'episodic' ? '事件' : '认知'
    const kind = row.assertion === 'fact' ? '事实' : '感受'
    console.log(
      `  #${row.id} [${track}|${row.category}|${kind}] ${row.score.toFixed(2)}  ${row.content}`,
    )
  }
  console.log(`  共 ${rows.length} 条`)
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])
  await pool.end()
}
