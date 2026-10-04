import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 把知识库文章的阅读量重置为 0，从真实点击重新累计。
 *
 * 为什么要重置：原来的种子脚本 `update-20260816.mjs` 写入的是**随机数**
 * （`80 + Math.floor(Math.random() * 900)`），所以库里那些 929、857、856……
 * 没有一次是真的 —— 它只是个好看的数字，不是统计结果。
 *
 * 阅读量的累加逻辑本身是有的（`/knowledge/article/:id` 打开详情时 +1），
 * 所以清零之后会自动开始积累真实数据。
 *
 * 代价：数字会从几百掉到 0，列表看起来冷清。但那是真的。
 *
 * 跑法：node scripts/reset-article-read-count.mjs
 */
const connection = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant',
})

try {
  const [before] = await connection.query(
    'SELECT COUNT(*) AS c, COALESCE(SUM(read_count), 0) AS total, COALESCE(MAX(read_count), 0) AS max FROM knowledge_article',
  )
  const stat = before[0]
  console.log(`重置前：${stat.c} 篇，阅读量合计 ${stat.total}，最高 ${stat.max}`)

  const [result] = await connection.query('UPDATE knowledge_article SET read_count = 0')
  console.log(`已把 ${result.affectedRows} 篇文章的阅读量归零`)

  const [after] = await connection.query(
    'SELECT COUNT(*) AS c, COALESCE(SUM(read_count), 0) AS total FROM knowledge_article',
  )
  console.log(`重置后：${after[0].c} 篇，阅读量合计 ${after[0].total}`)
  console.log('\n之后每打开一次文章详情会真实 +1（管理员在后台预览不算）。')
} finally {
  await connection.end()
}
