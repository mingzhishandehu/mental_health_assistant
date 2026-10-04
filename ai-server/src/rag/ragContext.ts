import { buildRetrievalQuery, type RewriteMessage } from './queryBuilder.js'
import { isRerankConfigured, rerank } from './rerank.js'
import { retrieve, type RetrievedChunk } from './retriever.js'

/**
 * 在线链路编排：改 → 编码 → 捞 → 排，并把每一环的降级都收敛在这一个函数里。
 *
 * 上层（聊天接口）只需要调它一次：拿到结果就把片段塞进上下文，拿到 null 就照常回答。
 * 上层不需要知道"哪一步可能失败"，那些判断全部在这里做完了。
 */

/**
 * 整条在线链路的总超时。
 *
 * 这个数字直接决定用户等首字的时间 —— 检索再准，让人干等 20 秒也是失败。
 * 实测编码服务延迟在 100ms 到 20s 之间跳，所以必须有这条硬线：
 * 超时就放弃 RAG 直接回答，而不是继续等。
 *
 * 注意：超时是"不再等它"，不是"取消它"。后台那次请求会自然跑完，
 * 白白浪费一点额度 —— 这个代价换取的是上层逻辑足够简单。
 */
const TOTAL_TIMEOUT_MS = 5_000

/** 粗筛候选数。重排只对少量候选做，所以这一步决定了重排的上限 */
const CANDIDATE_SIZE = 12

/**
 * 重排分数的保留阈值。
 *
 * 这个阈值只有**配合重排**才有意义：向量分数普遍挤在 0.4~0.6，
 * 定在哪都分不出好坏；重排后相关性差距会拉开（实测相关项 0.9+、无关项 0.01~0.2），
 * 0.3 能干净地把不相关的砍掉。
 */
const MIN_RERANK_SCORE = 0.3

/**
 * 每段资料最多带多少字。超长的段落会被截断，避免**一段**就占满整个预算。
 * 本库文章平均 313 字、段落更短，500 字足够覆盖绝大多数完整片段。
 */
const MAX_CHUNK_CHARS = 500

/**
 * 全部资料合计最多多少字。
 *
 * 之前这里**没有预算**：CANDIDATE_SIZE=12 段加起来可能是 3000 字，
 * 而记忆层严格限 640 字 —— 两边对"该往提示词里塞多少"的标准不一致。
 * 这个上限让知识库也守一条预算线，和记忆层对齐同一个原则：
 * 塞进上下文的东西要**有上限、可预期**。
 */
const MAX_TOTAL_CHARS = 2000

/**
 * 给检索结果套字符预算：逐段截断到 MAX_CHUNK_CHARS，累计超过 MAX_TOTAL_CHARS 就停。
 *
 * 停的顺序按重排分数从高到低（kept 已经是排好序的），所以先被预算砍掉的
 * 一定是相关性最靠后的那段 —— 预算约束落在"最不重要"的资料上。
 */
function applyBudget(chunks: RetrievedChunk[]): RetrievedChunk[] {
  const result: RetrievedChunk[] = []
  let total = 0
  for (const chunk of chunks) {
    const content = chunk.content.slice(0, MAX_CHUNK_CHARS)
    if (total + content.length > MAX_TOTAL_CHARS) break
    result.push({ ...chunk, content })
    total += content.length
  }
  return result
}

/** 交给上层拼进对话上下文的检索结果 */
export interface RagContext {
  /** 实际用于检索的查询（可能是改写后的）。出问题时先看它 */
  query: string
  chunks: RetrievedChunk[]
  /** 重排后的相关性分数，与 chunks 一一对应；未重排（降级）时为空数组 */
  scores: number[]
}

/**
 * 把检索结果拼成一段可以放进 system 消息的知识上下文。
 *
 * 下面那几条使用要求都不是客套话：
 *  - "不要照抄、不要说我查到了" —— 心理咨询场景里，机械引用资料会立刻破坏信任感，
 *    对方要的是被理解，不是听你念文档
 *  - "关系不大就忽略" —— 检索总会返回 top-k，但返回了不等于每条都该用上
 *  - "优先回应情绪" —— 这是本项目里知识库的定位：**辅助**，不是主角
 */
export function formatKnowledgeContext(context: RagContext): string {
  const items = context.chunks
    .map((chunk, i) => `【资料${i + 1}｜${chunk.title}】\n${chunk.content}`)
    .join('\n\n')

  return [
    '下面是从知识库里找到的相关资料，仅供参考：',
    '',
    items,
    '',
    '使用要求：',
    '1. 只在确实贴切时自然融入回答，不必把每一条都用上',
    '2. 不要照抄原文，用你自己的话结合对方此刻的处境来说',
    '3. 不要说"根据资料""我查到"这类话，那会让人感觉你在背书',
    '4. 如果这些资料和对方当下说的关系不大，就直接忽略，优先回应他的情绪',
  ].join('\n')
}

/**
 * 构建 RAG 上下文。
 * 返回 null 表示"这次没有可用的知识"，上层应当走不带知识库的正常回答。
 */
export async function buildRagContext(
  userMessage: string,
  history: RewriteMessage[] = [],
  longTermContext = '',
): Promise<RagContext | null> {
  return Promise.race([
    // runPipeline 内部已经把异常收敛成 null，所以这里不会有未处理的 rejection
    runPipeline(userMessage, history, longTermContext),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), TOTAL_TIMEOUT_MS)),
  ])
}

async function runPipeline(
  userMessage: string,
  history: RewriteMessage[],
  longTermContext: string,
): Promise<RagContext | null> {
  try {
    // 1. 改 —— 把残缺的问句补完整（默认是拼接历史，见 queryBuilder.ts 的实测对比）
    const query = await buildRetrievalQuery(userMessage, history, longTermContext)

    // 2 + 3. 编码 + 捞 —— retrieve 内部先编码问题，再和库里所有块比相似度
    const candidates = await retrieve(query, CANDIDATE_SIZE)
    if (candidates.length === 0) return null

    if (!isRerankConfigured()) return { query, chunks: applyBudget(candidates), scores: [] }

    // 4. 排 —— 重排并砍掉低分的
    try {
      const ranked = await rerank(query, candidates.map((chunk) => chunk.content))
      const kept = ranked.filter((item) => item.score >= MIN_RERANK_SCORE)

      // 全部低于阈值：说明这个问题在知识库里没有对应内容。
      // 返回 null 让上层走纯共情，而不是硬扯一段不相关的知识 —— 心理场景里乱答比不答危险
      if (kept.length === 0) return null

      return {
        query,
        chunks: applyBudget(kept.map((item) => candidates[item.index])),
        scores: kept.map((item) => item.score),
      }
    } catch (error) {
      // 重排挂了不等于检索没用，退回未重排的候选继续用
      console.warn(
        `[rag] 重排失败，改用向量检索结果: ${error instanceof Error ? error.message : String(error)}`,
      )
      return { query, chunks: applyBudget(candidates), scores: [] }
    }
  } catch (error) {
    // 编码或检索失败 —— 退回"没有 RAG"的正常回答，绝不能把对话卡住
    console.warn(
      `[rag] 检索链路失败，本次不引用知识库: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }
}
