import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * RAG 片段表。
 *
 * 设计要点（都是"选错了以后要返工"的地方）：
 *
 * 1. chunk_key 唯一键 —— 块的稳定身份，形如 "article-11-2"。
 *    文章重新切分后块数可能变（比如补了一段正文），靠它判断"这个块还在不在"，
 *    而不是靠 id 或数组下标。
 *
 * 2. content_hash —— 正文的 sha256。
 *    chunk_key 只说明"块还在"，说明不了"内容有没有改"。
 *    只有 hash 变了才需要重新调 embedding（那是这条链路里最贵的一步）。
 *
 * 3. embedding_model —— 算这个向量用的模型名。
 *    向量和模型是绑定的：换了 embedding 模型，旧向量和新问题就不在同一空间里，
 *    算出来的相似度全是噪声。有这一列才查得出"哪些向量该重建"。
 *
 * 4. embedding 用 JSON 而不是 BLOB —— 现在只有几十个块，JSON 能直接看、
 *    调试时肉眼可读。等块数上万再考虑 BLOB 或专用向量库，那时是一次纯迁移。
 *    （MySQL 8.4 没有原生 VECTOR 类型，要用得上 9.0+）
 *
 * 5. 只冗余 document_title，不冗余分类和标签。
 *    标题是检索结果的展示必需项，属于热路径，回查文章表不值得；
 *    分类和标签是文章级属性且会变，冗余在块上只会造成不一致，需要时 JOIN 即可。
 *
 * 6. 刻意没有 heading 列。
 *    切分默认不按标题断块，一个块可能横跨多个小标题，"这个块属于哪个标题"没有唯一答案；
 *    而且标题文本本来就在块正文里（loader 保留了 ## 写法）。加了反而是个会误导人的空列。
 *
 * 幂等：重复执行安全。
 * 跑法：node scripts/migrate-20260929-rag-chunk.mjs
 */
const DDL = `
CREATE TABLE IF NOT EXISTS \`rag_chunk\` (
  \`id\`              bigint       NOT NULL AUTO_INCREMENT,
  \`chunk_key\`       varchar(64)  COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '稳定去重键，形如 article-11-2',
  \`source_type\`     varchar(16)  COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'article' COMMENT '知识源类型',
  \`document_id\`     bigint       NOT NULL COMMENT '来源文档 id',
  \`chunk_index\`     int          NOT NULL COMMENT '块在文档内的序号，从 0 开始',
  \`document_title\`  varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '文章标题，检索结果展示用',
  \`content\`         text         COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '块正文',
  \`content_hash\`    char(64)     COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '正文 sha256，用于判断是否需要重算向量',
  \`embedding\`       json         DEFAULT NULL COMMENT '向量数组',
  \`embedding_model\` varchar(64)  COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '算这个向量的模型名',
  \`created_at\`      datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\`      datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_chunk_key\` (\`chunk_key\`),
  KEY \`idx_chunk_document\` (\`source_type\`,\`document_id\`)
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
  const [before] = await connection.query("SHOW TABLES LIKE 'rag_chunk'")
  const existed = before.length > 0

  await connection.query(DDL)

  const [columns] = await connection.query('SHOW COLUMNS FROM `rag_chunk`')
  const [count] = await connection.query('SELECT COUNT(*) AS c FROM `rag_chunk`')

  console.log(`rag_chunk ${existed ? '已存在，跳过创建' : '创建完成'}（${columns.length} 列，当前 ${count[0].c} 行）\n`)
  for (const column of columns) {
    const key = column.Key === 'UNI' ? ' UNIQUE' : column.Key === 'PRI' ? ' PK' : ''
    const nullable = column.Null === 'NO' ? ' NOT NULL' : ''
    console.log(`  ${column.Field.padEnd(17)} ${column.Type.padEnd(13)}${nullable}${key}`)
  }

  // 自检：唯一键真的拦得住重复写入吗？
  // "建表语句看着没问题、约束实际没生效"是最难发现的一类错误 —— 它要等到
  // 数据写重了、检索结果出现重复片段时才会暴露。这里插两条一样的 key 试一次。
  // 整段包在事务里最后回滚，不会往表里留测试数据。
  try {
    await connection.beginTransaction()
    const insertSelfCheck = (key) =>
      connection.query(
        'INSERT INTO `rag_chunk` (chunk_key, source_type, document_id, chunk_index, document_title, content, content_hash) ' +
        "VALUES (?, 'article', 0, 0, '', 'selfcheck', 'selfcheck')",
        [key],
      )
    await insertSelfCheck('__selfcheck__')
    let blocked = false
    try {
      await insertSelfCheck('__selfcheck__')
    } catch {
      blocked = true
    }
    console.log(`\n唯一键自检: ${blocked ? '重复写入被拦下（生效）' : '重复写入成功了 ← 要查，约束没生效'}`)
  } finally {
    await connection.rollback()
  }
} finally {
  await connection.end()
}
