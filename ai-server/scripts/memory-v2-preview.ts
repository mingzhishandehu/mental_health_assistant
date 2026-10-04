/**
 * 开发期验证脚本：记忆 v2 端到端 —— 双轨写入 → 消解演化 → 双轨读取。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/memory-v2-preview.ts
 *
 * 场景是一条跨月的咨询时间线，专门覆盖 v1 做不到的三件事：
 *   ① 时间线回溯 —— 3 月说过什么，9 月还查得到
 *   ② 变化 —— "想考研" 到 "不想考了"，旧的保留、新的取代，中间那步不能丢
 *   ③ 主观归属 —— "我妈只在乎成绩" 必须存成 "用户认为…"，不能变成客观结论
 *
 * 用 user_id = 997 测试，跑完清理。
 */
import { pool } from '../src/db.js'
import { captureEvents } from '../src/memory/capture.js'
import { consolidateMemories } from '../src/memory/consolidate.js'
import { formatMemoryContext, recallMemories } from '../src/memory/recall.js'
import { listAll, saveEvents } from '../src/memory/store.js'

const TEST_USER_ID = 997

/** 一条跨月的咨询时间线。第三轮是关键：它和第一轮构成"变化" */
const ROUNDS = [
  { at: '2026-03-15', label: '3 月 · 谈目标', message: '我打算考研，目标是本校，现在大三' },
  { at: '2026-04-02', label: '4 月 · 谈家里', message: '复习压力好大。我妈只在乎我的成绩，根本不管我累不累' },
  { at: '2026-09-20', label: '9 月 · 变了', message: '我不想考研了，压力太大了。最近两周总是凌晨三四点就醒' },
]

try {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])

  for (const [index, round] of ROUNDS.entries()) {
    const reference = new Date(`${round.at}T20:00:00`)
    console.log(`\n${'='.repeat(70)}`)
    console.log(`${round.label}（${round.at}）`)
    console.log(`用户："${round.message}"`)
    console.log('='.repeat(70))

    // ① 捕获：抽出事件
    const events = await captureEvents({ userMessage: round.message, reference })
    if (events.length === 0) {
      console.log('  → 没有值得记的事')
      continue
    }
    for (const event of events) {
      const when = event.occurredHint
        ? `${event.occurredHint}${event.occurredAt ? `(→${event.occurredAt})` : '（解析不出具体日期）'}`
        : '未提及时间'
      const kind = event.assertion === 'fact' ? '客观事实' : '主观感受'
      console.log(`  [捕获] ${kind} | ${event.category} | ${event.score.toFixed(2)} | 时间:${when}`)
      console.log(`         ${event.content}`)
    }

    // ② 落库（episodic 轨，只增不改）
    const saved = await saveEvents({
      userId: TEST_USER_ID,
      events,
      conversationId: `preview-${index}`,
    })
    console.log(`  [落库] 新增 ${saved.inserted} / 合并 ${saved.merged} / 丢弃 ${saved.skipped}`)

    // 脚本把三轮跨月对话在几秒内跑完，入库时间全是"刚刚"，时间线就没有意义了。
    // 这里手工把 created_at 改成对话真正发生的时间 —— 真实使用时它本来就等于
    // "用户说这话的时间"，不需要这一步。读取时"不知道事发生在何时"就靠它兜底。
    if (saved.eventIds.length > 0) {
      await pool.query(
        `UPDATE \`user_memory\` SET created_at = ? WHERE id IN (${saved.eventIds.map(() => '?').join(',')})`,
        [`${round.at} 20:00:00`, ...saved.eventIds],
      )
    }

    // ③ 归纳：和已有认知比对，决定强化 / 修正 / 取代 / 新增
    const consolidated = await consolidateMemories(
      TEST_USER_ID,
      saved.eventIds,
      `preview-${index}`,
    )
    console.log(
      `  [归纳] 新增认知 ${consolidated.created} / 强化 ${consolidated.reinforced} / ` +
      `修正 ${consolidated.refined} / 取代 ${consolidated.superseded}`,
    )
  }

  // ---- 数据库全貌：含已被取代的，能看清演化链 ----
  const all = await listAll(TEST_USER_ID)
  console.log(`\n${'='.repeat(70)}`)
  console.log(`库里共 ${all.length} 条`)
  console.log('='.repeat(70))
  for (const row of all) {
    const track = row.track === 'episodic' ? '事件' : '认知'
    const kind = row.assertion === 'fact' ? '事实' : '感受'
    const status = row.supersededBy ? `已被 #${row.supersededBy} 取代` : '当前有效'
    console.log(`  #${row.id} [${track}|${kind}] ${status}`)
    console.log(`      ${row.content}`)
  }

  // ---- 读取：三小步走一遍 ----
  const recalled = await recallMemories(TEST_USER_ID)
  console.log(`\n${'='.repeat(70)}`)
  console.log('注入给模型的内容')
  console.log('='.repeat(70))
  console.log(recalled ? `\n${formatMemoryContext(recalled)}\n` : '（没有可注入的记忆）')

  // ---- 检查是否真的做到了"变化可追溯" ----
  console.log('='.repeat(70))
  console.log('关键检查')
  console.log('='.repeat(70))
  const hasChange = (recalled?.changes.length ?? 0) > 0
  console.log(`  变化被捕捉到: ${hasChange ? '是' : '否 ← 要查，这是 v2 的核心能力'}`)
  const perceptionCount = all.filter((row) => row.assertion === 'perception').length
  console.log(`  标为主观感受的条数: ${perceptionCount}（"我妈只在乎成绩"那句必须在这里）`)
  const supersededCount = all.filter((row) => row.supersededBy).length
  console.log(`  被取代但保留的历史条数: ${supersededCount}（不是 0 才说明旧状态没被抹掉）`)
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])
  await pool.end()
}
