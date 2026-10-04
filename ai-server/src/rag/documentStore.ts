import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from '../config.js'
import { execute, query, queryOne } from '../db.js'
import { indexDocuments, type IndexResult } from './chunkStore.js'
import { parseFile } from './fileParser.js'
import type { Document } from './types.js'

/**
 * 上传文档（PDF / Word）的登记与索引。
 *
 * 和 article 那条链路的关系：解析出纯文本之后，**完全复用**同一套
 * 切分 → 编码 → 写的管线（chunkStore），只靠 sourceType 隔离。
 * 所以这里要写的只是"文件进出"和"状态流转"，不碰任何向量逻辑。
 */

/** 文档处理状态 */
export const DOCUMENT_STATUS = {
  /** 已登记，还没解析索引 */
  PENDING: 0,
  /** 已索引，可以被检索到 */
  INDEXED: 1,
  /** 处理失败，原因在 error_message 里 */
  FAILED: 2,
} as const

/** 解析出的正文少于这个长度就按失败处理 —— 几乎可以肯定是解析出问题了，不是文档本身短 */
const MIN_TEXT_LENGTH = 10

export interface KnowledgeDocumentRow {
  id: number
  title: string
  original_name: string
  stored_path: string
  mime_type: string
  file_size: number
  file_hash: string
  text_length: number
  status: number
  error_message: string | null
  uploaded_by: number
  created_at: string
}

/** 磁盘绝对路径：库里只存相对 uploadDir 的路径，换部署目录不会失效 */
function absolutePath(storedPath: string): string {
  return path.join(config.uploadDir, storedPath)
}

/** 文件内容 sha256，用来识别"同一份文件又传了一次" */
export async function hashFile(absoluteFilePath: string): Promise<string> {
  return createHash('sha256').update(await fs.readFile(absoluteFilePath)).digest('hex')
}

export async function findByHash(fileHash: string): Promise<KnowledgeDocumentRow | null> {
  return queryOne<KnowledgeDocumentRow>(
    'SELECT * FROM `knowledge_document` WHERE file_hash = ?',
    [fileHash],
  )
}

export async function getDocument(id: number): Promise<KnowledgeDocumentRow | null> {
  return queryOne<KnowledgeDocumentRow>('SELECT * FROM `knowledge_document` WHERE id = ?', [id])
}

/** 管理端列表项（camelCase，直接给前端用） */
export interface KnowledgeDocumentListItem {
  id: number
  title: string
  originalName: string
  mimeType: string
  fileSize: number
  textLength: number
  status: number
  errorMessage: string | null
  uploadedBy: number
  uploadedByName: string | null
  createdAt: string
  /** 这篇文档在 rag_chunk 里落了几个片段 —— 一眼看出它到底进没进索引 */
  chunkCount: number
}

/**
 * 管理端列表。
 * 带上 chunkCount 而不是让前端另发一次请求：状态说"已索引"却查不到片段，
 * 是最需要立刻发现的不一致，放在同一行数据里最省事。
 */
export async function listDocuments(): Promise<KnowledgeDocumentListItem[]> {
  return query<KnowledgeDocumentListItem>(
    'SELECT d.id, d.title, ' +
    'd.original_name AS originalName, d.mime_type AS mimeType, d.file_size AS fileSize, ' +
    'd.text_length AS textLength, d.status, d.error_message AS errorMessage, ' +
    'd.uploaded_by AS uploadedBy, u.nickname AS uploadedByName, d.created_at AS createdAt, ' +
    '(SELECT COUNT(*) FROM `rag_chunk` c WHERE c.source_type = ? AND c.document_id = d.id) AS chunkCount ' +
    'FROM `knowledge_document` d LEFT JOIN `user` u ON u.id = d.uploaded_by ' +
    'ORDER BY d.id DESC',
    ['document'],
  )
}

/**
 * 登记一份已经落到磁盘的文件（multer 存好之后调用）。
 *
 * **这里只登记，不解析**：解析加编码可能要几十秒，不该让上传的 HTTP 请求干等着。
 * 索引由调用方拿到 id 之后另行触发。
 *
 * 同一份文件重复上传会返回已存在的那条记录（幂等），而不是报错 ——
 * 上传两次本该是"我已经有了"，不是一个需要用户处理的错误。
 */
export async function registerDocument(input: {
  title: string
  originalName: string
  storedPath: string
  mimeType: string
  fileSize: number
  uploadedBy: number
}): Promise<{ row: KnowledgeDocumentRow; duplicated: boolean }> {
  const fileHash = await hashFile(absolutePath(input.storedPath))

  const existing = await findByHash(fileHash)
  if (existing) return { row: existing, duplicated: true }

  const result = await execute(
    'INSERT INTO `knowledge_document` ' +
    '(title, original_name, stored_path, mime_type, file_size, file_hash, status, uploaded_by) ' +
    'VALUES (?,?,?,?,?,?,?,?)',
    [
      input.title.slice(0, 200),
      input.originalName.slice(0, 255),
      input.storedPath,
      input.mimeType,
      input.fileSize,
      fileHash,
      DOCUMENT_STATUS.PENDING,
      input.uploadedBy,
    ],
  )

  const created = await getDocument(result.insertId)
  if (!created) throw new Error('文档记录写入失败')
  return { row: created, duplicated: false }
}

/**
 * 解析并索引一份已登记的文档：解析 → 切分 → 编码 → 写 rag_chunk → 更新状态。
 *
 * 无论成功失败都会把状态落到库里 —— 失败只抛异常不写状态的话，
 * 这条记录会永远停在"待索引"，用户看不出到底卡在哪。
 */
export async function indexDocument(documentId: number): Promise<IndexResult> {
  const row = await getDocument(documentId)
  if (!row) throw new Error(`文档 ${documentId} 不存在`)

  try {
    const parsed = await parseFile(absolutePath(row.stored_path), row.original_name)

    if (parsed.length < MIN_TEXT_LENGTH) {
      // 宁可判为失败，也不要往知识库里灌一篇空文档
      throw new Error(
        `只解析出 ${parsed.length} 个字符，判定为解析失败。` +
        (parsed.warnings[0] ?? ''),
      )
    }

    const document: Document = {
      id: row.id,
      sourceType: 'document',
      title: row.title,
      content: parsed.text,
      metadata: {
        // 上传文档没有分类，给个固定值 —— 检索结果展示时能一眼看出它来自上传文件
        categoryName: '上传文档',
        tags: [],
        publishedAt: row.created_at,
      },
    }

    const [result] = await indexDocuments([document])

    await execute(
      'UPDATE `knowledge_document` SET status = ?, text_length = ?, error_message = NULL WHERE id = ?',
      [DOCUMENT_STATUS.INDEXED, parsed.length, row.id],
    )
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await execute(
      'UPDATE `knowledge_document` SET status = ?, error_message = ? WHERE id = ?',
      [DOCUMENT_STATUS.FAILED, message.slice(0, 500), row.id],
    )
    throw error
  }
}

/**
 * 删除文档：块、记录、磁盘文件一起清掉。
 * 顺序是先删块再删记录 —— 反过来中途失败的话，
 * 会留下一批再也找不到主人的孤儿向量，还会被检索到。
 */
export async function deleteDocument(documentId: number): Promise<void> {
  const row = await getDocument(documentId)
  if (!row) return

  await execute('DELETE FROM `rag_chunk` WHERE source_type = ? AND document_id = ?', [
    'document',
    documentId,
  ])
  await execute('DELETE FROM `knowledge_document` WHERE id = ?', [documentId])
  // 文件删不掉不影响数据一致性（库里已经没它了），忽略即可
  await fs.unlink(absolutePath(row.stored_path)).catch(() => {})
}
