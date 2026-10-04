import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 长期记忆表 v2 —— 重做数据模型。
 *
 * v1 的问题（都是被指出来的，不是自己想到的）：
 *   1. 只有"画像"，没有"事件" —— 咨询的核心动作是回看时间线
 *      （"你上个月说凌晨三四点醒，这周怎么样？"），画像字段答不了
 *   2. 没有时间维度 —— created_at 只是记账字段，不参与任何逻辑
 *   3. 没有冲突消解 —— 前后矛盾的两条会同时存在，模型随机挑一条
 *   4. 主观客观不分 —— "我妈只在乎成绩"（感受）被存成"母亲只在乎成绩"（事实），
 *      之后每次对话都把它当前提，用户的认知偏差被系统不断强化
 *
 * v2 的关键变化：
 *   - `track` 双轨：episodic（用户说过的事，只增不改）/ semantic（归纳出的稳定特征）
 *   - `assertion`：fact（用户陈述的客观事实）/ perception（用户的主观感受与判断）
 *   - `occurred_at` + `occurred_hint`：三个时间点含义不同，见下面注释
 *   - `superseded_by`：语义轨的演化链，旧的不删，标记被谁取代
 *   - `source_ids`：语义记忆能回溯到它是由哪几条事件归纳出来的
 *
 * 幂等：表为空时重建；非空则拒绝执行（避免误删数据）。
 * 跑法：node scripts/migrate-20261002-memory-v2.mjs
 */
const DDL = `
CREATE TABLE IF NOT EXISTS \`user_memory\` (
  \`id\`                     bigint       NOT NULL AUTO_INCREMENT,
  \`user_id\`                bigint       NOT NULL COMMENT '记忆归属的用户',
  \`track\`                  varchar(16)  COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'episodic=用户说过的事 / semantic=归纳出的稳定特征',
  \`content\`                varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '记忆正文',
  \`assertion\`              varchar(16)  COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'fact=用户陈述的客观事实 / perception=用户的主观感受与判断',
  \`category\`               varchar(32)  COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'fact/relationship/goal/concern/preference',
  \`occurred_at\`            datetime     DEFAULT NULL COMMENT '事件发生的时间；模糊说法(latest等)解析不出来时为 NULL',
  \`occurred_hint\`          varchar(64)  COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户原话里的时间说法，如「上个月」',
  \`score\`                  decimal(3,2) NOT NULL DEFAULT 0.50 COMMENT '重要性 0~1',
  \`mention_count\`          int          NOT NULL DEFAULT 1 COMMENT '被反复提到的次数',
  \`superseded_by\`          bigint       DEFAULT NULL COMMENT '被哪条取代（演化链，NULL=当前有效）',
  \`superseded_at\`          datetime     DEFAULT NULL,
  \`source_ids\`             varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '语义记忆由哪些事件归纳而来',
  \`source_conversation_id\` varchar(64)  COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`created_at\`             datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\`             datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_memory_dedupe\` (\`user_id\`,\`track\`,\`content\`),
  KEY \`idx_memory_user_track\` (\`user_id\`,\`track\`,\`superseded_by\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`

const connection = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  const [exists] = await connection.query("SHOW TABLES LIKE 'user_memory'")
  if (exists.length > 0) {
    const [count] = await connection.query('SELECT COUNT(*) AS c FROM `user_memory`')
    if (count[0].c > 0) {
      console.error(`表里已有 ${count[0].c} 行数据，拒绝重建。请先确认是否要保留。`)
      process.exit(1)
    }
    await connection.query('DROP TABLE `user_memory`')
    console.log('旧表为空，已删除，准备按 v2 结构重建')
  }

  await connection.query(DDL)

  const [columns] = await connection.query('SHOW COLUMNS FROM `user_memory`')
  console.log(`\nuser_memory v2 就绪（${columns.length} 列）\n`)
  for (const column of columns) {
    const key = column.Key === 'UNI' ? ' UNIQUE' : column.Key === 'PRI' ? ' PK' : ''
    console.log(`  ${column.Field.padEnd(24)} ${column.Type.padEnd(13)}${column.Null === 'NO' ? ' NOT NULL' : ''}${key}`)
  }

  // 自检：同一用户 + 同一轨道 + 同样内容应被唯一键拦住；
  // 但**同内容出现在不同轨道**应当允许（事件和归纳结论可以字面相同）
  try {
    await connection.beginTransaction()
    const insert = (track, content) =>
      connection.query(
        'INSERT INTO `user_memory` (user_id, track, content, assertion, category, score) VALUES (?,?,?,?,?,?)',
        [1, track, content, 'fact', 'fact', 0.5],
      )
    await insert('episodic', '__selfcheck__')
    let sameTrackBlocked = false
    try {
      await insert('episodic', '__selfcheck__')
    } catch {
      sameTrackBlocked = true
    }
    let crossTrackAllowed = true
    try {
      await insert('semantic', '__selfcheck__')
    } catch {
      crossTrackAllowed = false
    }
    console.log(
      `\n自检: 同轨道重复内容${sameTrackBlocked ? '被拦下（生效）' : '写进去了 ← 要查'}；` +
      `跨轨道同内容${crossTrackAllowed ? '允许（正确）' : '被拦了 ← 要查'}`,
    )
  } finally {
    await connection.rollback()
  }
} finally {
  await connection.end()
}
