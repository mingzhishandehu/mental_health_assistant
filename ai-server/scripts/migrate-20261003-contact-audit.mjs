import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 联系方式查看审计表。
 *
 * ## 为什么需要它
 * 预警里要带用户的联系方式（危机干预得能联系上人），但联系方式是**最高敏感度**的隐私：
 * 泄露会直接导致骚扰、诈骗。而"查看预警"这个权限本身是给管理员的 ——
 * 万一有人借这个入口去翻用户电话，没有任何机制能发现。
 *
 * 所以这里做两件事：
 *   ① 联系方式**默认只显示掩码**（138****5678），列表里扫不到完整号码
 *   ② 每次点开完整信息，**记一条流水**（谁、看了谁、什么时候、从哪来）
 *
 * 审计表的价值不在"能拦住"，而在"**事后查得出**" ——
 * 知道有记录这件事本身，就会让滥用的人犹豫。
 *
 * 跑法：node scripts/migrate-20261003-contact-audit.mjs
 */
const c = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  await c.query(
    'CREATE TABLE IF NOT EXISTS `admin_contact_view_log` (' +
      '`id` bigint NOT NULL AUTO_INCREMENT,' +
      "`admin_id` bigint NOT NULL COMMENT '查看者（管理员）'," +
      "`alert_id` bigint DEFAULT NULL COMMENT '通过哪条预警进入的；为 NULL 表示其他入口'," +
      "`target_user_id` bigint NOT NULL COMMENT '被查看联系方式的用户'," +
      '`ip` varchar(64) DEFAULT NULL,' +
      '`user_agent` varchar(255) DEFAULT NULL,' +
      "`viewed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '查看时间'," +
      'PRIMARY KEY (`id`),' +
      'KEY `idx_view_admin_time` (`admin_id`, `viewed_at`),' +
      'KEY `idx_view_target_time` (`target_user_id`, `viewed_at`)' +
      ") COMMENT '联系方式查看流水：谁在什么时候看了谁的联系方式'",
  )
  console.log('  admin_contact_view_log 表已就绪')

  const [cols] = await c.query('SHOW COLUMNS FROM `admin_contact_view_log`')
  console.log(`  共 ${cols.length} 列：${cols.map((x) => x.Field).join(', ')}`)

  const [count] = await c.query('SELECT COUNT(*) AS c FROM `admin_contact_view_log`')
  console.log(`  当前流水：${count[0].c} 条`)
} finally {
  await c.end()
}
