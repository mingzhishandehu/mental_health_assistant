import { config } from '../config.js'
import { query } from '../db.js'
import { embedQuery } from './embedding.js'
import { cosineSimilarity, toVector } from './vector.js'

/**
 * 检索（在线链路的「捞」）：把用户问题编码成向量，和库里所有块的向量比相似度，取前 topK。
 *
 * 为什么在 Node 内存里算，而不是交给数据库：
 *   向量存在 JSON 列里，MySQL 8.4 既没有向量类型也没有向量函数（要 9.0+），
 *   而当前只有几十个块 —— 全读进内存算一遍比任何方案都快。
 *   等块数上万，换掉这个函数的内部实现（上向量索引）即可，接口不用变。
 */

export interface RetrievedChunk {
  chunkKey: string
  documentId: number
  chunkIndex: number
  title: string
  content: string
  /** 余弦相似度，越大越相关 */
  score: number
}

export async function retrieve(queryText: string, topK = 10): Promise<RetrievedChunk[]> {
  const queryVector = await embedQuery(queryText)

  // 只取当前模型算的向量：库里可能还留着换模型之前的旧向量，
  // 它们的维度和空间都不一样，混进来算出来的分数毫无意义
  const rows = await query<{
    chunk_key: string
    document_id: number
    chunk_index: number
    document_title: string
    content: string
    embedding: unknown
  }>(
    'SELECT chunk_key, document_id, chunk_index, document_title, content, embedding ' +
    'FROM `rag_chunk` WHERE embedding IS NOT NULL AND embedding_model = ?',
    [config.embedding.model],
  )

  const scored: RetrievedChunk[] = []
  for (const row of rows) {
    const vector = toVector(row.embedding)
    if (!vector) continue
    if (vector.length !== queryVector.length) {
      // 不静默跳过：维度对不上说明这条向量是别的模型留下的，必须说出来
      console.warn(
        `[rag] 跳过维度不符的块 ${row.chunk_key}（${vector.length} vs ${queryVector.length}）`,
      )
      continue
    }
    scored.push({
      chunkKey: row.chunk_key,
      documentId: row.document_id,
      chunkIndex: row.chunk_index,
      title: row.document_title,
      content: row.content,
      score: cosineSimilarity(queryVector, vector),
    })
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, topK)
}
