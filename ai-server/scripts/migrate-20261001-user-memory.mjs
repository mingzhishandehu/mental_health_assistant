import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 用户长期记忆表。
 *
 * 和现有"记忆"的区别，先理清楚免得重复造：
 *   - `chatMemory`（aiService 里的内存 Map）—— **单次会话内**的上下文，进程重启就没
 *   - `consultation_message` —— 对话原文，全量存着，但那是"记录"不是"记忆"
 *   - `emotion_diary` —— 用户**主动**写的
 *   - 这张 `user_memory` —— 系统**自己**从对话里提炼出来的、跨会话长期有效的关于这个人的信息
 *     （身份、重要的人、目标、反复出现的困扰、稳定偏好）
 *
 * 几个关键列：
 *   - `content` 唯一键的一部分：先做精确去重（同一句话不重复存）。
 *     语义去重（"我在准备考研" vs "用户正在准备考研"）留给维护阶段，那要用向量
 *   - `mention_count`：同一件事被反复提到 → 越重要。维护阶段会用它调整权重
 *   - `score` 用 decimal(3,2)：0.00~9.99，实际只用 0~1，比 float 精确、比 tinyint 直观
 *   - `category` 用 varchar 不用 tinyint：分类是会变的（以后可能加新类型），
 *     存英文可读的 key，调试时直接看得懂，不用回来查映射表
 *
 * 幂等：重复执行安全。
 * 跑法：node scripts/migrate-20261001-user-memory.mjs
 */
const DDL = `
CREATE TABLE IF NOT EXISTS \`user_memory\` (
  \`id\`                     bigint       NOT NULL AUTO_INCREMENT,
  \`user_id\`                bigint       NOT NULL COMMENT '记忆归属的用户',
  \`content\`                varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '记忆正文，一句陈述句',
  \`category\`               varchar(32)  COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'fact/relationship/goal/concern/preference',
  \`score\`                  decimal(3,2) NOT NULL DEFAULT 0.50 COMMENT '重要性 0~1',
  \`mention_count\`          int          NOT NULL DEFAULT 1 COMMENT '被反复提到的次数',
  \`source_conversation_id\` varchar(64)  COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '来源会话',
  \`created_at\`             datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\`             datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_memory_user_content\` (\`user_id\`,\`content\`),
  KEY \`idx_memory_user_score\` (\`user_id\`,\`score\`)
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
  const [before] = await connection.query("SHOW TABLES LIKE 'user_memory'")
  const existed = before.length > 0

  await connection.query(DDL)

  const [columns] = await connection.query('SHOW COLUMNS FROM `user_memory`')
  const [count] = await connection.query('SELECT COUNT(*) AS c FROM `user_memory`')

  console.log(`user_memory ${existed ? '已存在，跳过创建' : '创建完成'}（${columns.length} 列，当前 ${count[0].c} 行）\n`)
  for (const column of columns) {
    const key = column.Key === 'UNI' ? ' UNIQUE' : column.Key === 'PRI' ? ' PK' : ''
    console.log(`  ${column.Field.padEnd(24)} ${column.Type.padEnd(13)}${column.Null === 'NO' ? ' NOT NULL' : ''}${key}`)
  }

  // 自检：同一用户 + 同样内容应该被唯一键拦住（换个用户则允许）
  // 仅在 v1 结构（无 track 列）下执行：v1 的自检 INSERT 不含 v2 必填的 track/assertion，
  // 在 v2 表上会误报失败；v2 结构的去重自检由 migrate-20261002-memory-v2.mjs 负责。
  const hasTrackColumn = columns.some((column) => column.Field === 'track')
  if (hasTrackColumn) {
    console.log('\n检测到 v2 结构（track 列存在），跳过 v1 去重自检（由 memory-v2 迁移负责）')
  } else {
    try {
      await connection.beginTransaction()
      const insert = (userId, content) =>
        connection.query(
          'INSERT INTO `user_memory` (user_id, content, category, score) VALUES (?, ?, ?, ?)',
          [userId, content, 'fact', 0.5],
        )
      await insert(1, '__selfcheck__')
      let sameUserBlocked = false
      try {
        await insert(1, '__selfcheck__')
      } catch {
        sameUserBlocked = true
      }
      let otherUserAllowed = true
      try {
        await insert(2, '__selfcheck__')
      } catch {
        otherUserAllowed = false
      }
      console.log(
        `\n去重自检: 同一用户重复内容${sameUserBlocked ? '被拦下（生效）' : '写进去了 ← 要查'}；` +
        `不同用户的相同内容${otherUserAllowed ? '允许（正确）' : '被拦了 ← 要查'}`,
      )
    } finally {
      await connection.rollback()
    }
  }
} finally {
  await connection.end()
}
