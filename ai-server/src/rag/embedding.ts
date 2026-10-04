import { config } from '../config.js'
import { HttpError, withRetry } from '../utils/retry.js'

/**
 * 编码：把文本转成向量。
 *
 * 离线（编码知识片段）和在线（编码用户问题）都走这里，**必须用同一个模型** ——
 * 换了模型，新旧向量就不在同一个空间里，算出来的相似度全是噪声，而且不会报错。
 *
 * 接口是 OpenAI 兼容的 /embeddings（这里用硅基流动）：
 *   POST {baseUrl}/embeddings
 *   { model, input: string | string[] }
 *   → { data: [{ embedding: number[], index }], usage }
 */

/**
 * 单次请求最多编码多少条。
 * 实测：延迟主要取决于**请求次数**，而不是批量大小 —— 1 条要 20s、2 条要 33s。
 * 既然每发一次请求本身就贵，那就该把批量设大、减少往返：20 个块一次装下，
 * 比切成 3 批发 3 次快得多。（设成 8 反而更慢，我试过了）
 */
const MAX_BATCH_SIZE = 32
/**
 * 单次请求超时。实测单请求能到 33s，留一倍余量。
 * ⚠️ 这个上游延迟极不稳定（快时 20 条 3.7s，慢时 1 条 20s），
 * 所以在线链路编码用户问题时**必须做超时降级**，绝不能让它把对话卡死。
 */
const EMBEDDING_TIMEOUT_MS = 60_000

export function isEmbeddingConfigured(): boolean {
  return Boolean(config.embedding.apiKey)
}

interface EmbeddingResponse {
  data?: Array<{ embedding?: number[]; index?: number }>
}

/**
 * 编码一批文本，返回与输入**等长且顺序一致**的向量数组。
 * 超过 MAX_BATCH_SIZE 会自动分批，调用方不用管。
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []
  if (!isEmbeddingConfigured()) throw new Error('未配置 EMBEDDING_API_KEY')

  const vectors: number[][] = []
  for (let i = 0; i < texts.length; i += MAX_BATCH_SIZE) {
    vectors.push(...(await embedBatchWithRetry(texts.slice(i, i + MAX_BATCH_SIZE))))
  }
  return vectors
}

/** 编码一批，失败自动重试（上游抽风是常态，调用方不该自己去关心这件事） */
function embedBatchWithRetry(texts: string[]): Promise<number[][]> {
  return withRetry(() => embedBatch(texts), { label: `Embedding（${texts.length} 条）` })
}

async function embedBatch(texts: string[]): Promise<number[][]> {
  const response = await fetch(`${config.embedding.baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.embedding.apiKey}`,
    },
    body: JSON.stringify({ model: config.embedding.model, input: texts }),
    signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
  })

  if (!response.ok) {
    // 把上游的报错正文带出来 —— 401（key 错）和 400（模型名错）光看状态码分不清
    const detail = await response.text().catch(() => '')
    throw new HttpError(`HTTP ${response.status} ${detail.slice(0, 200)}`, response.status)
  }

  const json = (await response.json()) as EmbeddingResponse
  if (!Array.isArray(json.data) || json.data.length !== texts.length) {
    throw new Error(`Embedding 返回条数不符: 期望 ${texts.length}，实际 ${json.data?.length ?? 0}`)
  }

  // 接口不保证返回顺序，每一项都带 index —— 按 index 归位，比直接信任数组顺序稳
  return [...json.data]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((item, i) => {
      if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
        throw new Error(`Embedding 第 ${i} 条没有返回向量`)
      }
      return item.embedding
    })
}

/** 编码单个查询文本（在线链路用）。单独包一层，避免调用方到处写 `[text]` */
export async function embedQuery(text: string): Promise<number[]> {
  const [vector] = await embedTexts([text])
  return vector
}
