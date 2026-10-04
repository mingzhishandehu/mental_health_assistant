import { config } from '../config.js'
import { HttpError, withRetry } from '../utils/retry.js'

/**
 * 构造检索查询：把"用户这一句 + 对话历史"变成一句拿得去检索的查询。
 *
 * 为什么必须有这一步：
 *   向量检索只看得到传进去的那句话。用户第五轮说"那它怎么办"，
 *   单看这句编码出来的向量和任何知识片段都不像 —— **不是检索算法差，是输入本身残缺**。
 *
 * 两种策略，默认 concat（拼接）：
 *   - concat：把最近几轮对话直接拼进查询。零成本、零延迟、结果确定
 *   - llm：让模型把指代补全。更"聪明"，但可能把指代解错
 *
 * 为什么默认不是 LLM 改写 —— 实测数据（同一段对话、同一个问题"那它怎么办呢"）：
 *   仅 LLM 改写    0.6023  #14 压力堆积时的自我照顾清单   ← 解错了：把"它"当成"工作压力"
 *   仅拼接         0.6442  #24 失眠不用硬扛               ← 正确，且分数最高
 *   改写 + 拼接    0.5692  #16 睡眠与情绪                 ← 正确，但语义被稀释、分数更低
 * 用户真实意图是失眠，LLM 却因为盯住最近一句的"换工作"而跑偏了。
 * 对**检索**来说召回比精度重要：拼接会把所有线索都带上，而改写一旦丢掉关键线索，
 * 后面的重排也救不回来 —— 候选里根本没有正确的那一篇。
 */

/**
 * 请求改写模型的超时。刻意压得很短：
 * 改写是在线链路的第一步，它花的时间用户全都要等，还会挤占后面编码和重排的预算。
 */
const REWRITE_TIMEOUT_MS = 2_000
/** 最多用多少条历史：够还原指代就行，多了纯浪费 token */
const HISTORY_LIMIT = 6
/** 拼接/改写结果的长度上限，超出就只保留尾部（越近的对话越可能含指代对象） */
const MAX_QUERY_LENGTH = 300
/** 改写结果单独的合理上限：超过这个数说明模型在长篇大论，不是在给一个问题 */
const MAX_REWRITTEN_LENGTH = 200

/** 故意和 aiService 的 ChatMessage 同构，这样调用方不用做类型转换 */
export interface RewriteMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
}

/**
 * 只留真正的对话内容。
 *
 * 用白名单而不是"排除 system"：消息类型以后还会加（tool 就是刚加的一个），
 * 黑名单每加一种类型都要回头改一遍，漏一处就静默地把不相干的内容拼进检索查询。
 *
 * 要排除的两类各有原因：
 *   system —— 提示词和知识资料，拿"你是一位心理支持助手…"去检索没有意义
 *   tool   —— 工具返回的原始数据，那是给模型看的中间产物，不是"用户说过的话"
 */
function dialogHistory(history: RewriteMessage[]): RewriteMessage[] {
  return history.filter(
    (message) => message.role === 'user' || message.role === 'assistant',
  )
}

export type RetrievalQueryStrategy = 'concat' | 'llm'

const SYSTEM_PROMPT = [
  '你的任务是把用户最新说的一句话，改写成一句可以独立检索的问题。',
  '要求：',
  '1. 补全指代 —— 把"它""这个""那样"还原成对话历史里具体指的东西',
  '2. 保留原意，不添加历史里没有的信息，也不要去回答这个问题',
  '3. 只输出改写后的那一句，不要解释、不要引号、不要加"改写为："之类的前缀',
  '如果最新这句话本身已经足够完整，原样输出即可。',
].join('\n')

/** 拼接策略：把最近几轮对话直接贴到当前问题前面 */
function concatQuery(userMessage: string, history: RewriteMessage[]): string {
  const recent = dialogHistory(history)
    .slice(-HISTORY_LIMIT)
    .map((message) => message.content)
    .join(' ')
  const combined = `${recent} ${userMessage}`.trim()
  return combined.length > MAX_QUERY_LENGTH ? combined.slice(-MAX_QUERY_LENGTH) : combined
}

/** LLM 改写策略。失败/结果不可信时返回 null，由调用方决定退路 */
async function llmRewrite(
  userMessage: string,
  history: RewriteMessage[],
): Promise<string | null> {
  const transcript = dialogHistory(history)
    .slice(-HISTORY_LIMIT)
    .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.content}`)
    .join('\n')

  try {
    const rewritten = await withRetry(
      async () => {
        const response = await fetch(`${config.rewrite.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.rewrite.apiKey}`,
          },
          body: JSON.stringify({
            model: config.rewrite.model,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              {
                role: 'user',
                content: `对话历史：\n${transcript}\n\n最新一句：${userMessage}\n\n改写结果：`,
              },
            ],
            temperature: 0,
            max_tokens: 120,
          }),
          signal: AbortSignal.timeout(REWRITE_TIMEOUT_MS),
        })

        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          throw new HttpError(`HTTP ${response.status} ${detail.slice(0, 200)}`, response.status)
        }
        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>
        }
        const content = json.choices?.[0]?.message?.content
        if (!content) throw new Error('模型没有返回内容')
        return content
      },
      { label: '查询改写', attempts: 2 },
    )

    const clean = rewritten
      .trim()
      .replace(/^["'“”]|["'“”]$/g, '')
      .trim()
    if (!clean || clean.length > MAX_REWRITTEN_LENGTH) return null
    return clean
  } catch (error) {
    console.warn(
      `[rag] 查询改写失败，退回拼接: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }
}

/**
 * 得到用于检索的查询。任何异常都不会抛出 —— 这一步只允许让检索变好，
 * 不允许让检索失败，最差也要能拿到一句"历史拼接"的结果。
 *
 * @param longTermContext 长期记忆摘要（如"用户考研已放弃、正在找工作"）。
 *                        拼在问题前作为背景，让检索能关联上"上周说过的话"。
 *                        没有它，"那我该怎么办"这种指代句会检索不到任何东西。
 */
export async function buildRetrievalQuery(
  userMessage: string,
  history: RewriteMessage[] = [],
  longTermContext = '',
): Promise<string> {
  // 长期记忆拼在最前：它是**背景**，不是要改写的内容。
  // 这样"（背景：考研已放弃）那我该怎么办"才能被编码成能命中相关文章的向量。
  const queryWithMemory = longTermContext
    ? `（背景：${longTermContext}）${userMessage}`
    : userMessage

  // 没有历史就没有指代可补，直接用原话（含长期记忆背景）—— 顺便省掉一次调用
  if (history.length === 0) return queryWithMemory

  if (config.rewrite.strategy === 'llm' && config.rewrite.apiKey) {
    const rewritten = await llmRewrite(queryWithMemory, history)
    if (rewritten) return rewritten
  }

  return concatQuery(queryWithMemory, history)
}
