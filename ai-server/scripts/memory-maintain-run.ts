/**
 * 对所有真实用户跑一遍记忆维护。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/memory-maintain-run.ts
 * 也可以挂到定时任务里，比如每天凌晨跑一次。
 *
 * 和 memory-maintain-preview.ts 的区别：那个用假数据验证逻辑，这个动真实数据。
 * 所以它只做归档（可逆），不做任何删除。
 */
import { pool, query } from '../src/db.js'
import { effectiveScore, idleDays, maintainMemories } from '../src/memory/maintain.js'
import { listForMaintenance } from '../src/memory/store.js'

try {
  const users = await query<{ id: number; username: string }>(
    'SELECT id, username FROM `user` ORDER BY id',
  )

  let totalArchived = 0

  for (const user of users) {
    const before = await listForMaintenance(user.id)
    if (before.length === 0) continue

    const report = await maintainMemories(user.id)
    totalArchived += report.archived

    console.log(
      `用户 #${user.id} ${user.username}: 记忆 ${report.scanned} 条，` +
      `本次归档 ${report.archived} 条` +
      (report.alreadyArchived ? `（另有 ${report.alreadyArchived} 条此前已归档）` : ''),
    )
    for (const item of report.items) {
      console.log(`    归档 #${item.id}（有效分 ${item.effective}，闲置 ${item.idleDays} 天）: ${item.content}`)
    }

    // 顺带报一下"分数掉得最狠但还没到归档线"的几条 —— 它们是最接近退场的
    const nearRetire = before
      .filter((memory) => !memory.archivedAt && !memory.supersededBy)
      .map((memory) => ({ memory, effective: effectiveScore(memory), idle: idleDays(memory) }))
      .filter((item) => item.effective < 0.4)
      .sort((a, b) => a.effective - b.effective)
      .slice(0, 3)

    for (const item of nearRetire) {
      console.log(
        `    接近退场：有效分 ${item.effective}，闲置 ${item.idle} 天: ${item.memory.content.slice(0, 40)}`,
      )
    }
  }

  if (totalArchived === 0) console.log('没有需要归档的记忆。')
  else console.log(`\n共归档 ${totalArchived} 条（只是移出活跃集合，内容全都保留着，随时可恢复）`)
} finally {
  await pool.end()
}
