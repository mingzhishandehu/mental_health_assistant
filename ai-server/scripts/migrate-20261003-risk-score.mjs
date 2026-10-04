import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 给预警加风险分数字段。
 *
 * 背景：检测从「关键词命中 → 判是否危机」改成了「**每条消息都打 0-100 的心理风险分**
 * → 分数达到阈值就报警」。关键词从"门槛"降级为"线索"。
 *
 * 存这个分数有两个用处：
 *   ① 后台能显示"这条是 92 分"，比"高危/需关注"两档更有信息量
 *   ② 阈值调过之后，能回头看清"当时这条到底多少分"，方便复盘漏报/误报
 *
 * 跑法：node scripts/migrate-20261003-risk-score.mjs
 */
const c = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})
try {
  const [cols] = await c.query('SHOW COLUMNS FROM `crisis_alert`')
  if (cols.some((x) => x.Field === 'risk_score')) {
    console.log('  crisis_alert.risk_score 已存在，跳过')
  } else {
    await c.query(
      'ALTER TABLE `crisis_alert` ADD COLUMN `risk_score` int DEFAULT NULL ' +
        "COMMENT '模型给出的 0-100 心理风险分；阈值 85=高危 / 60=需关注'",
    )
    console.log('  crisis_alert.risk_score 已添加')
  }
  const [again] = await c.query('SHOW COLUMNS FROM `crisis_alert`')
  console.log(`\n  当前列数：${again.length}`)
} finally {
  await c.end()
}
