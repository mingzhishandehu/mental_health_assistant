import 'dotenv/config'
import mysql from 'mysql2/promise'

const connection = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  const [columns] = await connection.query("SHOW COLUMNS FROM `user` LIKE 'security_question'")
  if (columns.length === 0) {
    await connection.query("ALTER TABLE `user` ADD COLUMN security_question VARCHAR(200) NULL COMMENT '密保问题'")
    await connection.query("ALTER TABLE `user` ADD COLUMN security_answer VARCHAR(255) NULL COMMENT '密保答案(bcrypt)'")
    console.log('security columns added')
  } else {
    console.log('security columns already exist')
  }
} finally {
  await connection.end()
}
