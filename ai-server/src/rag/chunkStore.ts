import { createHash } from 'node:crypto'
import { config } from '../config.js'
import { execute, query, withTransaction } from '../db.js'
import { splitDocument } from './chunker.js'
import { loadAllDocuments } from './documentLoader.js'
import { embedTexts } from './embedding.js'
import type { Document } from './types.js'
import { toVector } from './vector.js'

/**
 * 落库：把切好的块和它们的向量写进 rag_chunk。
 *
 * 写入策略选的是「读旧 → 算差量 → 全删全插」，而不是逐条 diff-update：
 *
 *   - 全删全插：简单、不会留残留，但每次都把所有向量重算一遍（embedding 是最贵的一步）
 *   - 逐条 diff：省调用，但要生成 UPDATE/INSERT/DELETE 三种语句，代码量和出错面都翻倍
 *   - 这里取中：先读出旧向量按 content_hash 建缓存，只为**对不上的块**调 embedding，
 *     然后在一个事务里全删全插。省掉了最贵的调用，同时避开 diff 的复杂度。
 *
 * 复用键用的是 **content_hash 而不是 chunk_key**：
 * 文章里插一段内容，后面所有块的序号都会后移（article-11-0 变成 article-11-1），
 * 但文字其实没变 —— 按 key 复用会把它们全部重算，按 hash 复用才是对的。
 */

/** 落库结果，用来观察增量到底省了多少次编码 */
export interface IndexResult {
  documentId: number
  title: string
  /** 切出来的块总数 */
  total: number
  /** 复用了已有向量、没调 embedding 的块数 */
  reused: number
  /** 真正调了 embedding 的块数 */
  encoded: number
}

export interface IndexStats {
  /** 表内块总数 */
  total: number
  /** 已经带向量的块数 */
  withVector: number
  /** 语料里已发布文章数 */
  documents: number
}

const INSERT_SQL =
  'INSERT INTO `rag_chunk` ' +
  '(chunk_key, source_type, document_id, chunk_index, document_title, content, content_hash, embedding, embedding_model) ' +
  'VALUES (?,?,?,?,?,?,?,?,?)'

function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * 读该文档已有的向量，按 content_hash 建索引。
 *
 * 两个过滤条件都必要：
 *   - embedding IS NOT NULL：还没编码过的块没有可复用的东西
 *   - embedding_model = 当前模型：**换了 embedding 模型，旧向量全部作废**。
 *     这个条件少写，换模型后会静默复用一批不同空间的向量，检索结果全是噪声且不报错。
 */
async function loadVectorCache(doc: Document): Promise<Map<string, number[]>> {
  const rows = await query<{ content_hash: string; embedding: unknown }>(
    'SELECT content_hash, embedding FROM `rag_chunk` ' +
    'WHERE source_type = ? AND document_id = ? AND embedding IS NOT NULL AND embedding_model = ?',
    [doc.sourceType, doc.id, config.embedding.model],
  )

  const cache = new Map<string, number[]>()
  for (const row of rows) {
    const vector = toVector(row.embedding)
    // 注意：这里绝对不能写成 try/catch 包住 JSON.parse 就完事。
    // 上一版就是这么写的，结果是"解析失败被静默吞掉 → 缓存永远为空 → 每次都全量重编码"，
    // 表面上一切正常，只是慢 20 倍。**过度防御会把 bug 藏起来。**
    if (vector) cache.set(row.content_hash, vector)
    else console.warn(`[rag] 块 ${row.content_hash.slice(0, 8)}… 的向量无法解析，将重新编码`)
  }
  return cache
}

/** 索引若干篇文档：只对内容变化过的块重新编码，然后整篇替换 */
export async function indexDocuments(docs: Document[]): Promise<IndexResult[]> {
  const results: IndexResult[] = []

  for (const doc of docs) {
    const chunks = splitDocument(doc)
    const cache = await loadVectorCache(doc)

    const prepared = chunks.map((chunk) => {
      const hash = contentHash(chunk.content)
      return { chunk, hash, vector: cache.get(hash) ?? null }
    })

    // 只有缓存里找不到的才需要编码
    const pending = prepared.filter((item) => item.vector === null)
    if (pending.length > 0) {
      const vectors = await embedTexts(pending.map((item) => item.chunk.content))
      pending.forEach((item, i) => {
        item.vector = vectors[i]
      })
    }

    await withTransaction(async (connection) => {
      // 整篇替换：先删掉这篇文档的所有旧块，避免切分结果变少时留下孤儿行
      await connection.execute('DELETE FROM `rag_chunk` WHERE source_type = ? AND document_id = ?', [
        doc.sourceType,
        doc.id,
      ])
      for (const item of prepared) {
        await connection.execute(INSERT_SQL, [
          item.chunk.id,
          doc.sourceType,
          doc.id,
          item.chunk.index,
          item.chunk.title,
          item.chunk.content,
          item.hash,
          JSON.stringify(item.vector),
          config.embedding.model,
        ])
      }
    })

    results.push({
      documentId: doc.id,
      title: doc.title,
      total: prepared.length,
      reused: prepared.length - pending.length,
      encoded: pending.length,
    })
  }

  return results
}

/**
 * 全量重建索引，并清理孤儿块。
 *
 * 孤儿清理不是可选项：loadAllDocuments 只读 status = 1 的文章，
 * 所以一篇**被下线或删除**的文章，它的块会一直留在表里 ——
 * 检索时照样能命中，等于把已经撤下来的内容继续说给用户听。这是内容安全问题。
 */
export async function indexAllDocuments(): Promise<{ results: IndexResult[]; orphansDeleted: number }> {
  const docs = await loadAllDocuments()
  const results = await indexDocuments(docs)

  const keptIds = docs.map((doc) => doc.id)
  // 用 execute 而不是 query：只有 execute 的返回值里带 affectedRows，
  // 拿它才知道这次到底清掉了几个孤儿块。
  // NOT IN () 是语法错误，所以语料为空时要走另一条分支。
  // （文章量很大时这个 IN 列表会很长，到那时改成建临时表关联即可）
  const orphanDelete = keptIds.length
    ? await execute(
        'DELETE FROM `rag_chunk` WHERE source_type = ? AND document_id NOT IN (' +
        keptIds.map(() => '?').join(',') + ')',
        ['article', ...keptIds],
      )
    : await execute('DELETE FROM `rag_chunk` WHERE source_type = ?', ['article'])

  return { results, orphansDeleted: orphanDelete.affectedRows }
}

/** 表内统计，给验证脚本用 */
export async function getIndexStats(): Promise<IndexStats> {
  const [row] = await query<{ total: number; with_vector: number }>(
    'SELECT COUNT(*) AS total, SUM(embedding IS NOT NULL) AS with_vector FROM `rag_chunk`',
  )
  const [docRow] = await query<{ c: number }>(
    'SELECT COUNT(DISTINCT document_id) AS c FROM `rag_chunk` WHERE source_type = ?',
    ['article'],
  )
  return {
    total: Number(row?.total ?? 0),
    withVector: Number(row?.with_vector ?? 0),
    documents: Number(docRow?.c ?? 0),
  }
}
