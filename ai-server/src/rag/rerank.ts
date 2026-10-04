import { config } from '../config.js'
import { HttpError, withRetry } from '../utils/retry.js'

/**
 * 重排（在线链路的「排」）：让专门的相关性模型重新给候选打分。
 *
 * 为什么向量检索之后还需要它：
 *   向量检索是**双塔**结构 —— 问题和文档各自独立编码，互相没见过面，
 *   只能比"整体像不像"。rerank 是**交叉编码**，问题和文档一起送进模型，
 *   能捕捉"问题里的哪个词对应文档里的哪句话"这种细粒度匹配，明显更准。
 *   代价是慢得多（每个候选都要单独算一遍），所以只对少量候选做 ——
 *   标准用法：向量检索先粗筛 top-20，再 rerank 精排出 top-3。
 */

const RERANK_TIMEOUT_MS = 60_000

export interface RerankResult {
  /** 在候选数组里的下标，对应传入 documents 的顺序 */
  index: number
  /** 相关性得分，越大越相关 */
  score: number
}

interface RerankResponse {
  results?: Array<{ index?: number; relevance_score?: number }>
}

export function isRerankConfigured(): boolean {
  return Boolean(config.rerank.apiKey)
}

/**
 * 对一批候选文档重排，返回按相关性降序的结果（含原下标，调用方自己对应回原文）。
 * topN 不传则返回全部候选的打分。
 */
export async function rerank(
  query: string,
  documents: string[],
  topN?: number,
): Promise<RerankResult[]> {
  if (documents.length === 0) return []
  if (!isRerankConfigured()) throw new Error('未配置 RERANK_API_KEY')

  const json = await withRetry(
    async () => {
      const response = await fetch(`${config.rerank.baseUrl}/rerank`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.rerank.apiKey}`,
        },
        body: JSON.stringify({
          model: config.rerank.model,
          query,
          documents,
          // 只要分数和下标：原文我们自己手里就有，让上游回传一份纯属浪费带宽
          return_documents: false,
          ...(topN ? { top_n: topN } : {}),
        }),
        signal: AbortSignal.timeout(RERANK_TIMEOUT_MS),
      })

      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new HttpError(`HTTP ${response.status} ${detail.slice(0, 200)}`, response.status)
      }
      return (await response.json()) as RerankResponse
    },
    { label: `Rerank（${documents.length} 个候选）` },
  )

  if (!Array.isArray(json.results)) {
    throw new Error('Rerank 返回结构异常：缺少 results')
  }

  // 上游通常已经排好序，这里再排一次：不依赖"上游一定会排序"这个假设
  return json.results
    .filter((item) => typeof item.index === 'number')
    .map((item) => ({ index: item.index as number, score: Number(item.relevance_score) || 0 }))
    .sort((a, b) => b.score - a.score)
}
