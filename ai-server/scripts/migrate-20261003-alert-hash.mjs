import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 给预警加「内容指纹」，用来消除重复报警。
 *
 * ## 为什么要去重
 * 同一条用户消息可能被重复送达（客户端断线重连、用户连点发送、SSE 重发）。
 * 消息落库那边有 `isInitial` 判断挡住了重复插入，
 * **但预警检测没有对应的去重** —— 实测出现过"发一句话，弹两个一模一样的警报"。
 *
 * ## 为什么是指纹而不是唯一索引
 * 如果用 `UNIQUE(session_id, message_hash)` 做硬约束，会引入一个危险的副作用：
 * 用户**隔几天又说了一遍同样的话**（这在心理场景里很常见，而且往往意味着情况在恶化），
 * 会因为"这条已经报过"而被丢掉 —— **那是漏报，比重复报警严重得多。**
 *
 * 所以这里只存指纹、不建约束，去重在代码里按**时间窗**判断（默认 10 分钟内算同一次）。
 * 超过窗口的同样的话，是新的信号，必须再报一次。
 *
 * 跑法：node scripts/migrate-20261003-alert-hash.mjs
 */
const connection = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  const [columns] = await connection.query('SHOW COLUMNS FROM `crisis_alert`')
  const hasHash = columns.some((column) => column.Field === 'message_hash')

  if (hasHash) {
    console.log('  crisis_alert.message_hash 已存在，跳过')
  } else {
    await connection.query(
      'ALTER TABLE `crisis_alert` ADD COLUMN `message_hash` varchar(64) DEFAULT NULL ' +
        "COMMENT '触发消息的内容指纹（sha256），用于在时间窗内去重；不建唯一约束，避免漏报'",
    )
    // 只是查询用的普通索引，不是唯一索引 —— 见文件顶部说明
    await connection.query('ALTER TABLE `crisis_alert` ADD INDEX `idx_crisis_hash` (`session_id`, `message_hash`)')
    console.log('  crisis_alert.message_hash 已添加（普通索引，不是唯一约束）')
  }

  // 顺手看看库里有没有历史重复
  const [dups] = await connection.query(
    "SELECT session_id AS sid, DATE_FORMAT(created_at,'%Y-%m-%d %H:%i') AS minute, COUNT(*) AS c " +
      'FROM `crisis_alert` GROUP BY sid, minute HAVING c > 1 ORDER BY minute DESC LIMIT 5',
  )
  if (dups.length > 0) {
    console.log('\n  注意：库里还有历史上产生的重复预警（新逻辑只对之后生效）：')
    for (const row of dups) {
      console.log(`    会话#${row.sid}  ${row.minute}  ${row.c} 条`)
    }
    console.log('  需要的话可以手动清掉：保留每组最早的一条，其余删除。')
  }
} finally {
  await connection.end()
}
