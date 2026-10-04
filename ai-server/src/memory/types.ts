/**
 * 长期记忆的契约（v2）。
 *
 * v1 只有"画像字段"，被指出四个根本缺陷后重做：
 *   ① 没有情景记忆 —— 但咨询的核心动作就是回看时间线，画像字段答不了
 *   ② 没有时间维度 —— "变化"本身才是信息，v1 把它丢了
 *   ③ 没有冲突消解 —— 前后矛盾的两条会同时存在
 *   ④ 主观客观不分 —— 用户的感受被存成客观事实，之后每次对话都当前提
 */

/**
 * 记忆的两条轨道。**这是 v2 的核心结构**。
 *
 *   episodic —— 用户说过的事。只增不改、永不覆盖，天然是一条时间线。
 *   semantic —— 从事件里归纳出的稳定特征。可以演化、可以被取代，但旧的不删。
 *
 * 分工：episodic 保真（发生过什么），semantic 保用（现在该怎么理解这个人）。
 * v1 只有 semantic 那一轨，所以既回溯不了过去，也看不出变化。
 */
export type MemoryTrack = 'episodic' | 'semantic'

/**
 * 断言的归属。这一列是**心理场景的安全阀**。
 *
 *   fact       —— 用户陈述的客观事实（"我有个弟弟"）
 *   perception —— 用户的主观感受、判断、归因（"我妈只在乎我的成绩"）
 *
 * 混起来的后果很具体：把 perception 存成 fact，注入后模型会当客观结论说出口 ——
 * "你妈妈经常批评你"。在咨询里这句话是有害的，等于替用户把他的负面认知再确认一遍；
 * 而且一旦写进记忆就变成"系统已知事实"，之后每次对话都当前提，偏差被不断强化。
 *
 * 没有 interpretation（系统推断）这一值 —— 那是**从源头就不该生成**的东西。
 */
export type MemoryAssertion = 'fact' | 'perception'

/**
 * 记忆分类。只有五类，刻意不细分：
 * 分类要交给模型判断，类别越多越容易分错，而分错等于读取时漏召回。
 */
export type MemoryCategory = 'fact' | 'relationship' | 'goal' | 'concern' | 'preference'

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'fact',
  'relationship',
  'goal',
  'concern',
  'preference',
]

export const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  fact: '身份背景',
  relationship: '重要的人',
  goal: '目标与计划',
  concern: '反复出现的困扰',
  preference: '稳定偏好',
}

/** 捕获产出的一条事件（写入 episodic 轨） */
export interface CapturedEvent {
  content: string
  assertion: MemoryAssertion
  category: MemoryCategory
  score: number
  /** 用户原话里的时间说法，如「上个月」；没有则为 null */
  occurredHint: string | null
  /** 由 occurredHint 解析出的绝对日期（YYYY-MM-DD）；解析不出来为 null */
  occurredAt: string | null
}

/** 归纳产出的一条稳定认知（写入 semantic 轨） */
export interface ConsolidatedBelief {
  content: string
  assertion: MemoryAssertion
  category: MemoryCategory
  score: number
  /** 由哪些事件归纳而来（episodic 的 id），保证结论可回溯 */
  sourceIds: number[]
}

/** 库里的一条记忆 */
export interface UserMemoryRow {
  id: number
  userId: number
  track: MemoryTrack
  content: string
  assertion: MemoryAssertion
  category: MemoryCategory
  occurredAt: string | null
  occurredHint: string | null
  score: number
  mentionCount: number
  /** 被哪条取代；NULL 表示当前有效 */
  supersededBy: number | null
  supersededAt: string | null
  sourceIds: string | null
  createdAt: string
  /** 最后一次被选进上下文的时间；从没用过则为 null */
  lastUsedAt: string | null
  /** 被选进上下文的次数。和 mentionCount 不同：那个是"用户提过几次" */
  useCount: number
  /** 归档时间；NULL 表示活跃。归档不等于删除，内容和时间线都还在 */
  archivedAt: string | null
}
