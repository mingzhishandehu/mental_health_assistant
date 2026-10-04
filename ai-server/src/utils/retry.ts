/**
 * 调外部 HTTP 服务用的小工具。
 *
 * 为什么单独抽出来：RAG 里有**两处**要调外部服务（embedding、rerank），
 * 而"该不该重试"这件事很容易写错 ——
 *   4xx 是请求本身有问题（key 错、模型名不对、额度不足），重试一万次也不会变；
 *   超时 / 5xx / 429 重试往往就过了。
 * 两处各写一遍，迟早有一处写歪。
 */

/** 带状态码的 HTTP 错误，用来判断这次失败值不值得重试 */
export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) return error.status >= 500 || error.status === 429
  return true // 超时、网络错误一律可重试
}

export interface RetryOptions {
  /** 总尝试次数（含首次） */
  attempts?: number
  /** 重试基础间隔，按尝试次数线性退避：1s、2s… */
  baseDelayMs?: number
  /** 出错信息里带上的动作名，方便定位是哪一步失败 */
  label?: string
}

export async function withRetry<T>(run: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? 3
  const baseDelayMs = options.baseDelayMs ?? 1000
  const label = options.label ?? '请求'

  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      if (!isRetryable(error) || attempt === attempts) break
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt))
    }
  }

  const reason = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`${label}失败（已尝试 ${attempts} 次）: ${reason}`)
}
