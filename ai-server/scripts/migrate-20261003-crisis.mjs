import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 高危预警 + 管理员分级所需的表结构。
 *
 * 背景：原来只有一个 `isAdmin` 开关 —— 只要登录成管理员，就能看所有人的心理倾诉全文。
 * 这在心理场景里是不能接受的（倾诉内容是最高敏感级别）。
 *
 * 改成两级：
 *   is_super_admin = 1  → 学校唯一的最高管理员，可以查看任意会话全文
 *   普通管理员           → 只能看情绪和统计数据；
 *                          只有发生高危预警时，才通过**预警详情**看到触发那一段对话
 *
 * 这里有个关键设计：预警里的 `excerpt` 存的是**对话片段快照**，不是"指向某条消息的引用"。
 * 这样普通管理员看预警时**不需要任何会话读取权限** —— 他们看到的就是危机那一刻的上下文，
 * 而不是那个用户全部的倾诉史。**最小暴露**，而不是"开了预警就等于开了全库"。
 *
 * 幂等：字段/表已存在则跳过。跑法：node scripts/migrate-20261003-crisis.mjs
 */
const connection = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  // ---------- 1. user 表加超管字段 ----------
  const [userColumns] = await connection.query('SHOW COLUMNS FROM `user`')
  const hasSuperAdmin = userColumns.some((column) => column.Field === 'is_super_admin')

  if (hasSuperAdmin) {
    console.log('  user.is_super_admin 已存在，跳过')
  } else {
    await connection.query(
      'ALTER TABLE `user` ADD COLUMN `is_super_admin` tinyint NOT NULL DEFAULT 0 ' +
        "COMMENT '1=最高管理员（可以查看任意会话全文）；普通管理员为 0'",
    )
    console.log('  user.is_super_admin 已添加')
  }

  // ---------- 2. 高危预警表 ----------
  await connection.query(
    'CREATE TABLE IF NOT EXISTS `crisis_alert` (' +
      '`id` bigint NOT NULL AUTO_INCREMENT,' +
      '`user_id` bigint NOT NULL COMMENT \'出现危机的用户\',' +
      '`session_id` bigint NOT NULL,' +
      '`message_id` bigint DEFAULT NULL COMMENT \'触发预警的那条消息\',' +
      "`level` varchar(16) NOT NULL DEFAULT 'high' COMMENT 'high=明确危机表达，medium=需要关注'," +
      '`reason` varchar(500) DEFAULT NULL COMMENT \'判断依据（模型给出的理由）\',' +
      '`matched_keywords` varchar(255) DEFAULT NULL COMMENT \'命中的关键词，用于回溯为什么被筛出来\',' +
      '`excerpt` varchar(1000) DEFAULT NULL COMMENT \'触发时的对话片段快照 —— 快照而非引用，因此查看预警不需要会话权限\',' +
      '`user_snapshot` varchar(255) DEFAULT NULL COMMENT \'用户信息快照（昵称/账号），列表页直接展示\',' +
      "`status` varchar(16) NOT NULL DEFAULT 'pending' COMMENT 'pending=待处理，handled=已处理'," +
      '`handled_by` bigint DEFAULT NULL,' +
      '`handled_at` datetime DEFAULT NULL,' +
      '`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,' +
      'PRIMARY KEY (`id`),' +
      'KEY `idx_crisis_status_created` (`status`, `created_at`),' +
      'KEY `idx_crisis_user_created` (`user_id`, `created_at`)' +
      ") COMMENT '高危预警：两类管理员都能看，是普通管理员接触对话内容的唯一入口'",
  )
  console.log('  crisis_alert 表已就绪')

  // ---------- 3. 把现有管理员标成超管 ----------
  // 迁移时把已有的管理员账号设为超管，保证升级后不会出现"没人能管理"的真空
  const [admins] = await connection.query(
    'SELECT id, username FROM `user` WHERE user_type = 2 ORDER BY id',
  )
  if (admins.length > 0) {
    await connection.query('UPDATE `user` SET is_super_admin = 1 WHERE user_type = 2')
    console.log(`  已把 ${admins.length} 个现有管理员(${admins.map((a) => a.username).join(', ')})标记为超管`)
    console.log('    （如需改为普通管理员，在后台里调整即可 —— 但至少要留一个超管）')
  }

  // ---------- 汇总 ----------
  const [columns] = await connection.query('SHOW COLUMNS FROM `crisis_alert`')
  console.log(`\ncrisis_alert 共 ${columns.length} 列：`)
  for (const column of columns) {
    console.log(`  ${column.Field.padEnd(18)} ${column.Type}`)
  }
  const [count] = await connection.query('SELECT COUNT(*) AS c FROM `crisis_alert`')
  console.log(`\n当前预警记录：${count[0].c} 条`)
} finally {
  await connection.end()
}
