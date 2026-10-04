import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 记忆维护所需的三列。
 *
 *   last_used_at —— 最后一次**被选进上下文**的时间。
 *     这是"长时间不用"的唯一依据，没有它就没法判断一条记忆还有没有用。
 *     注意是"被用到"而不是"被提到"：一条记忆可能三个月没被提起过，
 *     但每次对话都在被引用，那它显然还有用。
 *
 *   use_count —— 被选进上下文的次数。和 mention_count 不是一回事：
 *     mention_count 是"用户提过几次"，use_count 是"系统引用过几次"。
 *
 *   archived_at —— 归档时间，NULL 表示活跃。
 *     用归档而不是删除：心理场景的记录不该无声消失，
 *     归档只是把它从活跃集合里移出去（不再注入），内容和时间线全部保留，
 *     将来要回溯或者恢复都还有。
 *
 * 幂等：列已存在则跳过。
 * 跑法：node scripts/migrate-20261002-memory-maintenance.mjs
 */
const COLUMNS = [
  {
    name: 'last_used_at',
    ddl: "ADD COLUMN `last_used_at` datetime DEFAULT NULL COMMENT '最后一次被选进上下文的时间'",
  },
  {
    name: 'use_count',
    ddl: "ADD COLUMN `use_count` int NOT NULL DEFAULT 0 COMMENT '被选进上下文的次数'",
  },
  {
    name: 'archived_at',
    ddl: "ADD COLUMN `archived_at` datetime DEFAULT NULL COMMENT '归档时间；NULL=活跃'",
  },
]

const connection = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  const [existing] = await connection.query('SHOW COLUMNS FROM `user_memory`')
  const existingNames = new Set(existing.map((column) => column.Field))

  for (const column of COLUMNS) {
    if (existingNames.has(column.name)) {
      console.log(`  ${column.name} 已存在，跳过`)
      continue
    }
    await connection.query(`ALTER TABLE \`user_memory\` ${column.ddl}`)
    console.log(`  ${column.name} 已添加`)
  }

  // 归档过滤会出现在每次读取里，给个索引
  const [indexes] = await connection.query('SHOW INDEX FROM `user_memory`')
  if (!indexes.some((index) => index.Key_name === 'idx_memory_user_archived')) {
    await connection.query(
      'ALTER TABLE `user_memory` ADD KEY `idx_memory_user_archived` (`user_id`, `archived_at`)',
    )
    console.log('  idx_memory_user_archived 已添加')
  } else {
    console.log('  idx_memory_user_archived 已存在，跳过')
  }

  const [columns] = await connection.query('SHOW COLUMNS FROM `user_memory`')
  const [count] = await connection.query('SELECT COUNT(*) AS c FROM `user_memory`')
  console.log(`\nuser_memory 现共 ${columns.length} 列，${count[0].c} 行\n`)
  for (const column of columns) {
    const key = column.Key === 'UNI' ? ' UNIQUE' : column.Key === 'PRI' ? ' PK' : ''
    console.log(`  ${column.Field.padEnd(24)} ${column.Type.padEnd(13)}${column.Null === 'NO' ? ' NOT NULL' : ''}${key}`)
  }
} finally {
  await connection.end()
}
