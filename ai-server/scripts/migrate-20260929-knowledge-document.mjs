import 'dotenv/config'
import mysql from 'mysql2/promise'

/**
 * 上传文档（PDF / Word）的知识库记录表。
 *
 * 为什么不复用 uploaded_file 表：那张表是"业务附件"表
 * （businessType / businessId / businessField），服务于文章封面这类挂载场景；
 * 而这里要存的是"一份要进 RAG 的知识源"，有解析状态、错误信息、文本长度这些它没有的东西。
 *
 * 为什么 author 用 uploaded_by 而不是复用 author_id：上传文档只允许管理员，
 * 记的是操作人，语义和文章的"作者"不一样，将来权限模型变了也不用改语义。
 *
 * file_hash 加唯一键：同一份文件重复上传没有任何意义（内容一样，向量也一样），
 * 与其让它悄悄在知识库里出现两份，不如在入库前就拦下来 —— 上层按"已存在"处理即可。
 *
 * 幂等：重复执行安全。
 * 跑法：node scripts/migrate-20260929-knowledge-document.mjs
 */
const DDL = `
CREATE TABLE IF NOT EXISTS \`knowledge_document\` (
  \`id\`            bigint       NOT NULL AUTO_INCREMENT,
  \`title\`         varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '展示标题，默认取文件名',
  \`original_name\` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '上传时的原始文件名',
  \`stored_path\`   varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '磁盘相对路径',
  \`mime_type\`     varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  \`file_size\`     bigint       NOT NULL DEFAULT 0,
  \`file_hash\`     char(64)     COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件内容 sha256，防重复上传',
  \`text_length\`   int          NOT NULL DEFAULT 0 COMMENT '解析出的字符数',
  \`status\`        tinyint      NOT NULL DEFAULT 0 COMMENT '0待索引 1已索引 2处理失败',
  \`error_message\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '失败原因',
  \`uploaded_by\`   bigint       NOT NULL COMMENT '上传的管理员 id',
  \`created_at\`    datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\`    datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_document_hash\` (\`file_hash\`),
  KEY \`idx_document_status\` (\`status\`)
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
  const [before] = await connection.query("SHOW TABLES LIKE 'knowledge_document'")
  const existed = before.length > 0

  await connection.query(DDL)

  const [columns] = await connection.query('SHOW COLUMNS FROM `knowledge_document`')
  const [count] = await connection.query('SELECT COUNT(*) AS c FROM `knowledge_document`')

  console.log(`knowledge_document ${existed ? '已存在，跳过创建' : '创建完成'}（${columns.length} 列，当前 ${count[0].c} 行）\n`)
  for (const column of columns) {
    const key = column.Key === 'UNI' ? ' UNIQUE' : column.Key === 'PRI' ? ' PK' : ''
    const nullable = column.Null === 'NO' ? ' NOT NULL' : ''
    console.log(`  ${column.Field.padEnd(15)} ${column.Type.padEnd(13)}${nullable}${key}`)
  }

  // 自检：唯一键真的拦得住重复上传吗（一样插入两次再回滚，不留数据）
  try {
    await connection.beginTransaction()
    const insert = (hash) =>
      connection.query(
        'INSERT INTO `knowledge_document` (title, original_name, stored_path, file_hash, uploaded_by) ' +
        "VALUES ('selfcheck', 'selfcheck.docx', '/tmp/selfcheck.docx', ?, 1)",
        [hash],
      )
    await insert('__selfcheck__')
    let blocked = false
    try {
      await insert('__selfcheck__')
    } catch {
      blocked = true
    }
    console.log(`\n文件去重自检: ${blocked ? '重复 hash 被拦下（生效）' : '重复写入成功了 ← 要查'}`)
  } finally {
    await connection.rollback()
  }
} finally {
  await connection.end()
}
