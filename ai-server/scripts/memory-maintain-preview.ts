/**
 * 开发期验证脚本：记忆维护 —— 降权与归档。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/memory-maintain-preview.ts
 *
 * 造一批不同"年龄"和"使用情况"的记忆，覆盖各种该归档 / 不该归档的组合。
 * 每一行都带了预期判定，脚本会自己核对 —— 否则光看输出没法判断对错。
 *
 * 用 user_id = 996 测试，跑完清理。
 */
import { pool } from '../src/db.js'
import {
  effectiveScore,
  idleDays,
  maintainMemories,
  restoreMemory,
} from '../src/memory/maintain.js'
import { listArchived, listEvents } from '../src/memory/store.js'
import type { MemoryAssertion, MemoryCategory, MemoryTrack, UserMemoryRow } from '../src/memory/types.js'

const TEST_USER_ID = 996
const NOW = new Date()

/** 每条：造什么数据 + 期望维护后的结果 */
const SCENARIOS: Array<{
  label: string
  track: MemoryTrack
  score: number
  createdAtDays: number
  lastUsedDays: number | null
  useCount: number
  expect: '保留' | '归档'
}> = [
  { label: '刚存下的事件', track: 'episodic', score: 0.8, createdAtDays: 0, lastUsedDays: null, useCount: 0, expect: '保留' },
  { label: '3 个月前的事件，从没用过', track: 'episodic', score: 0.6, createdAtDays: 90, lastUsedDays: null, useCount: 0, expect: '归档' },
  { label: '1 年前的事件，从没用过', track: 'episodic', score: 0.7, createdAtDays: 365, lastUsedDays: null, useCount: 0, expect: '归档' },
  { label: '1 年前的事件，但一直还在被引用', track: 'episodic', score: 0.7, createdAtDays: 365, lastUsedDays: 1, useCount: 20, expect: '保留' },
  { label: '低分事件 + 闲置 100 天', track: 'episodic', score: 0.35, createdAtDays: 100, lastUsedDays: null, useCount: 0, expect: '归档' },
  { label: '高分事件 + 闲置 100 天', track: 'episodic', score: 0.95, createdAtDays: 100, lastUsedDays: null, useCount: 0, expect: '保留' },
  // 认知轨一律不衰减，所以下面三条无论多老都不会被归档 ——
  // "家里人身体不好"这种只说一次的关键信息，正是靠这条规则留下来的
  { label: '1 年前的认知（长期目标）', track: 'semantic', score: 0.9, createdAtDays: 365, lastUsedDays: null, useCount: 0, expect: '保留' },
  { label: '2 年前的高分认知', track: 'semantic', score: 0.9, createdAtDays: 730, lastUsedDays: null, useCount: 0, expect: '保留' },
  { label: '2 年前的低分认知', track: 'semantic', score: 0.5, createdAtDays: 730, lastUsedDays: null, useCount: 0, expect: '保留' },
  { label: '10 年前的认知（极端情况）', track: 'semantic', score: 0.4, createdAtDays: 3650, lastUsedDays: null, useCount: 0, expect: '保留' },
  { label: '闲置 89 天（差一天到线）', track: 'episodic', score: 0.4, createdAtDays: 89, lastUsedDays: null, useCount: 0, expect: '保留' },
]

function daysAgo(days: number): string {
  const date = new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

try {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])

  const seeded: Array<{ id: number; scenario: (typeof SCENARIOS)[number] }> = []

  for (const [index, scenario] of SCENARIOS.entries()) {
    const [result] = await pool.query(
      'INSERT INTO `user_memory` ' +
      '(user_id, track, content, assertion, category, score, mention_count, use_count, created_at, last_used_at) ' +
      'VALUES (?,?,?,?,?,?,?,?,?,?)',
      [
        TEST_USER_ID,
        scenario.track,
        `[场景${index + 1}] ${scenario.label}`,
        'fact' satisfies MemoryAssertion,
        'concern' satisfies MemoryCategory,
        scenario.score,
        1,
        scenario.useCount,
        daysAgo(scenario.createdAtDays),
        scenario.lastUsedDays === null ? null : daysAgo(scenario.lastUsedDays),
      ],
    )
    seeded.push({ id: Number((result as { insertId: number }).insertId), scenario })
  }

  // ---- ① 降权：看每条现在值多少分 ----
  console.log(`\n=== ① 降权：有效分（原始分 → 衰减后）===`)
  console.log(`${'场景'.padEnd(32)} ${'轨道'.padEnd(9)} 原分   有效分  闲置   预期`)
  const rows = (await listEvents(TEST_USER_ID, 100).catch(() => [])) as UserMemoryRow[]
  const allRows = seeded.map(({ id, scenario }) => {
    const base: UserMemoryRow = {
      id,
      userId: TEST_USER_ID,
      track: scenario.track,
      content: `[场景${seeded.findIndex((s) => s.id === id) + 1}] ${scenario.label}`,
      assertion: 'fact',
      category: 'concern',
      occurredAt: null,
      occurredHint: null,
      score: scenario.score,
      mentionCount: 1,
      supersededBy: null,
      supersededAt: null,
      sourceIds: null,
      createdAt: daysAgo(scenario.createdAtDays),
      lastUsedAt: scenario.lastUsedDays === null ? null : daysAgo(scenario.lastUsedDays),
      useCount: scenario.useCount,
      archivedAt: null,
    }
    return { scenario, memory: base }
  })
  void rows

  for (const { scenario, memory } of allRows) {
    const effective = effectiveScore(memory, NOW)
    console.log(
      `${scenario.label.padEnd(32)} ${scenario.track.padEnd(9)} ` +
      `${scenario.score.toFixed(2)}   ${String(effective).padEnd(7)} ` +
      `${String(idleDays(memory, NOW)).padStart(4)}天  ${scenario.expect}`,
    )
  }

  // ---- ② 归档 ----
  const report = await maintainMemories(TEST_USER_ID, NOW)
  console.log(`\n=== ② 归档 ===`)
  console.log(`扫描 ${report.scanned} 条，归档 ${report.archived} 条`)
  for (const item of report.items) {
    console.log(`  #${item.id} 有效分 ${item.effective} 闲置 ${item.idleDays} 天: ${item.content}`)
  }

  // ---- ③ 核对预期 ----
  console.log(`\n=== ③ 核对 ===`)
  const archivedIds = new Set(report.items.map((item) => item.id))
  let failed = 0
  for (const { id, scenario } of seeded) {
    const actual = archivedIds.has(id) ? '归档' : '保留'
    const ok = actual === scenario.expect
    if (!ok) failed++
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${scenario.label} → 实际 ${actual}，预期 ${scenario.expect}`)
  }
  console.log(`  ${failed === 0 ? '全部符合预期' : `${failed} 条不符合预期 ← 要查`}`)

  // ---- ④ 归档后读取时确实看不到了 ----
  const activeEvents = await listEvents(TEST_USER_ID, 100)
  const archived = await listArchived(TEST_USER_ID)
  console.log(`\n=== ④ 归档的效果 ===`)
  console.log(`  读取路径能看到的: ${activeEvents.length} 条（归档的自动排除）`)
  console.log(`  归档区里存着:     ${archived.length} 条（内容都还在）`)

  // ---- ⑤ 恢复 ----
  if (report.items.length > 0) {
    const target = report.items[0]
    await restoreMemory(target.id)
    const afterRestore = await listArchived(TEST_USER_ID)
    console.log(`\n=== ⑤ 恢复 ===`)
    console.log(`  把 #${target.id} 恢复成活跃后，归档区剩 ${afterRestore.length} 条`)
    console.log(`  （归档本来就该是可逆的 —— 用户哪天说"那件事又发生了"，它就该回来）`)
  }

  // ---- ⑥ 认知轨的容量上限 ----
  // 用一个独立的 user_id，免得把上面几组数据搅乱
  const CAPACITY_USER_ID = 997
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [CAPACITY_USER_ID])

  console.log(`\n=== ⑥ 认知轨容量（上限 80）===`)
  const bulk = Array.from({ length: 90 }, (_, i) => [
    CAPACITY_USER_ID,
    'semantic',
    `容量测试用的认知 #${i + 1}`,
    'fact',
    'fact',
    (0.4 + (i % 6) * 0.08).toFixed(2),
    1,
  ])
  await pool.query(
    'INSERT INTO `user_memory` (user_id, track, content, assertion, category, score, mention_count) VALUES ?',
    [bulk],
  )

  const capReport = await maintainMemories(CAPACITY_USER_ID, NOW)
  const expectedDrop = 90 - 80
  console.log(`  造了 90 条 → 淘汰 ${capReport.beliefsDropped} 条（预期 ${expectedDrop}）`)
  console.log(
    `  ${capReport.beliefsDropped === expectedDrop ? '符合预期（淘汰的是分数最低的那批）' : '← 要查'}`,
  )

  const [survivorRows] = await pool.query(
    'SELECT COUNT(*) AS c FROM `user_memory` WHERE user_id = ? AND archived_at IS NULL',
    [CAPACITY_USER_ID],
  )
  const survivors = (survivorRows as Array<{ c: number }>)[0].c
  console.log(`  淘汰后仍活跃的认知: ${survivors} 条`)
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [CAPACITY_USER_ID])
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])
  await pool.end()
}
