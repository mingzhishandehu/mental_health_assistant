/**
 * 开发期验证脚本：模拟一次"管理员上传文档 → 进知识库 → 被检索到"。
 *
 * 跑法（在 ai-server 目录下）：
 *   npx tsx scripts/rag-upload-preview.ts "<文件路径>"
 *
 * 它绕过了 HTTP 层，直接把文件当"已经由 multer 落到磁盘"处理，
 * 为的是先验证核心链路：登记 → 解析 → 切分 → 编码 → 存 → 检索。
 * 接口（上传路由）在这条链路验证通过之后再加。
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from '../src/config.js'
import { pool, query } from '../src/db.js'
import { indexDocument, listDocuments, registerDocument } from '../src/rag/documentStore.js'
import { retrieve } from '../src/rag/retriever.js'

const source = process.argv[2]
if (!source) {
  console.error('用法: npx tsx scripts/rag-upload-preview.ts "<文件路径>"')
  process.exit(1)
}

const QUESTIONS = ['我总是拖着不想开始做事，怎么办', '拖延是不是意志力不够']

try {
  // 1. 模拟 multer 落盘：复制到 uploads/knowledge/ 下，文件名用随机 UUID
  const ext = path.extname(source).toLowerCase()
  const knowledgeDir = path.join(config.uploadDir, 'knowledge')
  await fs.mkdir(knowledgeDir, { recursive: true })
  const storedPath = path.join('knowledge', crypto.randomUUID() + ext)
  await fs.copyFile(source, path.join(config.uploadDir, storedPath))

  // 2. 登记（只写记录，不解析）
  const stat = await fs.stat(source)
  const { row, duplicated } = await registerDocument({
    title: path.basename(source, ext),
    originalName: path.basename(source),
    storedPath,
    mimeType:
      ext === '.pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    fileSize: stat.size,
    uploadedBy: 1,
  })
  console.log(`\n登记: #${row.id}「${row.title}」${duplicated ? '（内容相同，复用已有记录，幂等生效）' : ''}`)

  // 3. 解析 + 切分 + 编码 + 落库
  const indexed = await indexDocument(row.id)
  console.log(
    `索引: ${indexed.total} 个片段 | 新编码 ${indexed.encoded} | 复用向量 ${indexed.reused}`,
  )

  // 4. 检索验证 —— 这才是"进知识库"的最终标准
  for (const question of QUESTIONS) {
    const hits = await retrieve(question, 3)
    console.log(`\n问题: ${question}`)
    for (const [i, hit] of hits.entries()) {
      console.log(`  ${i + 1}. ${hit.score.toFixed(4)}  ${hit.chunkKey}  ${hit.title}`)
    }
  }

  // 5. 隔离性：article 源的块不该被动过
  const distribution = await query<{ source_type: string; n: number }>(
    'SELECT source_type, COUNT(*) AS n FROM `rag_chunk` GROUP BY source_type',
  )
  console.log('\nrag_chunk 里的来源分布:')
  for (const item of distribution) console.log(`  ${item.source_type.padEnd(10)} ${item.n} 块`)

  const documents = await listDocuments()
  console.log(`\nknowledge_document 共 ${documents.length} 条:`)
  for (const item of documents) {
    const statusText = item.status === 1 ? '已索引' : item.status === 0 ? '待索引' : '失败'
    console.log(
      `  #${item.id} ${item.title} | ${statusText} | ${item.textLength} 字 | ${item.chunkCount} 片段` +
      `${item.errorMessage ? ` | ${item.errorMessage}` : ''}`,
    )
  }
} finally {
  await pool.end()
}
