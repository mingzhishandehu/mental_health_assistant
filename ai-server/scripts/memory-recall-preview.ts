/**
 * 开发期验证脚本：读取阶段的「分类保底」到底有没有用。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/memory-recall-preview.ts
 *
 * 造的数据是**故意造歪的**：困扰类（concern）条数最多、分数也偏高。
 * 正是要看这种局面下，纯按分数排会漏掉什么。
 *
 * 预算也故意压到 120 字（真实值在 recall.ts 里是 600）：
 * 10 条记忆总共才占 160 多字、全装得下的话，保底机制根本没机会生效 ——
 * **观察一个机制，得先把它逼到有取舍的处境里。**
 *
 * 用 user_id = 998 测试，跑完清理。
 */
import { pool } from '../src/db.js'
import { formatMemoryContext, retrieveMemories, selectBeliefs } from '../src/memory/recall.js'
import type { MemoryCategory, UserMemoryRow } from '../src/memory/types.js'

const TEST_USER_ID = 998

/** 造一条**语义轨**的记忆 —— 分类保底只作用在这一轨上 */
const seed = (content: string, category: MemoryCategory, score: number) =>
  [TEST_USER_ID, 'semantic', content, 'fact', category, score, 1]

/** 10 条，其中 5 条是 concern —— 模拟一个"问题总被反复提起"的用户 */
const SEED = [
  seed('用户大三，正在准备考研，目标院校是本校', 'goal', 0.9),
  seed('用户的母亲经常批评他不够努力', 'relationship', 0.8),
  seed('用户长期入睡困难，躺下容易胡思乱想', 'concern', 0.85),
  seed('用户考试前会紧张到脑子一片空白', 'concern', 0.8),
  seed('用户和室友关系紧张，在宿舍待着不自在', 'concern', 0.75),
  seed('用户白天容易疲惫，注意力很难集中', 'concern', 0.7),
  seed('用户一旦开始拖延就会陷入自责', 'concern', 0.65),
  seed('用户是家里第一个大学生', 'fact', 0.7),
  seed('用户习惯在深夜写东西，那时思路最清楚', 'preference', 0.6),
  seed('用户不喜欢别人直接给建议，更希望先被听见', 'preference', 0.65),
]

/** 对照组的排序算法：只看分数，不做分类保底 */
function naiveRank(memories: UserMemoryRow[], budget: number): UserMemoryRow[] {
  const sorted = [...memories].sort((a, b) => b.score - a.score)
  const picked: UserMemoryRow[] = []
  let used = 0
  for (const memory of sorted) {
    if (used + memory.content.length > budget) continue
    picked.push(memory)
    used += memory.content.length
  }
  return picked
}

try {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])
  await pool.query(
    'INSERT INTO `user_memory` (user_id, track, content, assertion, category, score, mention_count) VALUES ?',
    [SEED],
  )

  // 手工制造"反复被提到"：入睡困难和母亲那两条，模拟用户多次说起
  await pool.query(
    'UPDATE `user_memory` SET mention_count = 5 WHERE user_id = ? AND content LIKE ?',
    [TEST_USER_ID, '%入睡困难%'],
  )
  await pool.query(
    'UPDATE `user_memory` SET mention_count = 4 WHERE user_id = ? AND content LIKE ?',
    [TEST_USER_ID, '%母亲%'],
  )

  // ---- ① 检索 ----
  const { beliefs, events } = await retrieveMemories(TEST_USER_ID)
  console.log(`\n=== ① 检索：语义轨候选 ${beliefs.length} 条、事件轨 ${events.length} 条 ===`)
  for (const memory of beliefs) {
    console.log(
      `  ${memory.score.toFixed(2)} x${memory.mentionCount} [${memory.category}] ${memory.content}`,
    )
  }

  // ---- ② 排序 ----
  const BUDGET = 120
  const naive = naiveRank(beliefs, BUDGET)
  const ranked = selectBeliefs(beliefs, BUDGET)

  const summarize = (list: UserMemoryRow[]) => {
    const counts = new Map<string, number>()
    for (const item of list) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
    return [...counts].map(([category, n]) => `${category}×${n}`).join('  ')
  }

  console.log(`\n=== ② 排序（预算 ${BUDGET} 字）===`)
  console.log(`  【对照】只按分数：${naive.length} 条 | ${summarize(naive)}`)
  for (const memory of naive) {
    console.log(`      ${memory.score.toFixed(2)} [${memory.category}] ${memory.content}`)
  }

  console.log(`\n  【实际】分类保底：${ranked.length} 条 | ${summarize(ranked)}`)
  for (const memory of ranked) {
    console.log(`      ${memory.score.toFixed(2)} [${memory.category}] ${memory.content}`)
  }

  const usedChars = ranked.reduce((sum, item) => sum + item.content.length, 0)
  console.log(`\n  字符占用：${usedChars} / ${BUDGET}`)

  // ---- ③ 注入 ----
  console.log('\n=== ③ 注入：拼出来的背景说明 ===\n')
  console.log(formatMemoryContext({ beliefs: ranked, changes: [], events: [] }))
  console.log('')
} finally {
  await pool.query('DELETE FROM `user_memory` WHERE user_id = ?', [TEST_USER_ID])
  await pool.end()
}
