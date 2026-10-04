/**
 * 向量工具：从数据库读回来、以及算相似度。
 * 写入侧（chunkStore）和读取侧（retriever）都要用，所以单独放。
 */

/**
 * 还原数据库里读出来的 embedding。
 *
 * 为什么不能直接 JSON.parse：**mysql2 对 JSON 列会自动反序列化**，
 * 读回来已经是数组了，再对它 JSON.parse 会先被转成 "0.01,-0.02,…" 然后解析失败。
 * （字段类型声明是 string，但运行时并不是。）
 *
 * 两种形态都兼容。上一版只写 JSON.parse、还用 try/catch 把异常吞掉，
 * 结果缓存永远为空、每次都全量重编码 —— 不报错，只是慢 20 倍。
 */
export function toVector(raw: unknown): number[] | null {
  if (Array.isArray(raw)) return raw.length > 0 ? (raw as number[]) : null
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null
    } catch {
      return null
    }
  }
  return null
}

/**
 * 余弦相似度，取值 -1~1，越大越相关。
 *
 * 实测本项目的 embedding 模型返回的向量**已经归一化**（模长 1.0），
 * 所以理论上可以退化成点积、省两次开方。但这里仍然算完整余弦 ——
 * 换成不归一化的模型时不会静默算错，代价几乎为零。
 *
 * 维度不一致直接抛错：那说明库里混进了别的模型算的向量，
 * 这时候算出任何数字都是无意义的，宁可炸掉（宁可报错，也不要静默出错）。
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`向量维度不一致: ${a.length} vs ${b.length}`)
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}
