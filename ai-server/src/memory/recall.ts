import { effectiveScore, markUsed } from './maintain.js'
import { listActiveBeliefs, listEvents, listPredecessors } from './store.js'
import { CATEGORY_LABELS, type MemoryCategory, type UserMemoryRow } from './types.js'

/**
 * 读取：把库里关于这位用户的记忆，挑出最该进这次对话的，拼成一段背景（v2：双轨）。
 *
 * 三个小步：检索（哪些够格）→ 排序（带哪几条）→ 注入（怎么变成文本）。
 *
 * 动手前先记住那个最容易搞错的判断：**记忆不是知识库**。
 * 知识库大、每次只有一小块相关，必须做向量检索；
 * 记忆是"关于同一个人"的、总量很小、且大部分长期有效 ——
 * 对它做向量检索既不必要也不合适。真实产品（ChatGPT / Claude 的 memory）
 * 都是把关键信息常驻上下文。所以这里的"检索"是**筛掉不够格的**，不是"找相似的"。
 *
 * v2 相比 v1 多了一整类信息进来：**变化**。
 * 咨询里"你上个月说凌晨三四点醒，这周怎么样"这种问句，靠的就是它。
 */

/** 长期认知的字符预算 */
const BELIEF_BUDGET = 400
/** 近期事件的字符预算 */
const EVENT_BUDGET = 240
/** 最多带几条近期事件 */
const EVENT_LIMIT = 6

export interface RecalledMemory {
  /** 当前有效的长期认知 */
  beliefs: UserMemoryRow[]
  /** 有演化链的认知：现在是 current，之前是 previous */
  changes: Array<{ current: UserMemoryRow; previous: UserMemoryRow }>
  /** 近期发生的事，按时间倒序 */
  events: UserMemoryRow[]
}

/* ------------------------------------------------------------------ *
 * ① 检索
 * ------------------------------------------------------------------ */

/**
 * 取出两条轨道的候选，不做取舍。
 *
 * 过滤条件只有 `user_id`，而且**绝不能漏** —— 这是隐私边界，
 * 漏了就是把别人的记忆读给这个人听，比不给记忆严重得多。
 *
 * 两个查询并发跑：它们互不依赖，串行白白多等一个来回。
 */
export async function retrieveMemories(
  userId: number,
): Promise<{ beliefs: UserMemoryRow[]; events: UserMemoryRow[] }> {
  const [beliefs, events] = await Promise.all([
    listActiveBeliefs(userId),
    listEvents(userId, EVENT_LIMIT * 3),
  ])
  return { beliefs, events }
}

/* ------------------------------------------------------------------ *
 * ② 排序
 * ------------------------------------------------------------------ */

/**
 * 排序分 = 有效分（重要性 + 被引用/被提起的加成，再乘时间衰减）。
 *
 * 这里直接用 maintain 里的 effectiveScore，而不是原始的 `score` ——
 * 否则"降权"就只体现在归档上，排序时老记忆照样占着前面的位置，
 * 维护等于白做。用同一个函数，保证"排序靠前的"和"不会被归档的"是同一批。
 */
const rankScore = (memory: UserMemoryRow): number => effectiveScore(memory)

/**
 * 挑出要带的长期认知。
 *
 * **分类保底是必须的**：困扰类（concern）天然容易被反复提起、分数也偏高，
 * 纯按分数取 top-K 会让它占满名额，注入进去就成了一份"问题清单" ——
 * 用户看到的是一个只盯着自己毛病的 AI。**这是会伤人的。**
 *
 * 按字符而不是条数截断：每条长短不一，"限 10 条"可能是 200 字也可能是 1000 字。
 * 两层循环用 continue 不用 break：break 会让一条长记忆把它后面所有分类的保底名额全废掉。
 */
export function selectBeliefs(beliefs: UserMemoryRow[], budget = BELIEF_BUDGET): UserMemoryRow[] {
  const sorted = [...beliefs].sort((a, b) => rankScore(b) - rankScore(a))

  const selected = new Set<UserMemoryRow>()
  const covered = new Set<MemoryCategory>()
  let used = 0

  for (const belief of sorted) {
    if (covered.has(belief.category)) continue
    if (used + belief.content.length > budget) continue
    selected.add(belief)
    covered.add(belief.category)
    used += belief.content.length
  }

  for (const belief of sorted) {
    if (selected.has(belief)) continue
    if (used + belief.content.length > budget) continue
    selected.add(belief)
    used += belief.content.length
  }

  return sorted.filter((belief) => selected.has(belief))
}

/** 挑出要带的近期事件。事件轨已经按时间倒序，这里只做预算截断 */
export function selectEvents(events: UserMemoryRow[], budget = EVENT_BUDGET): UserMemoryRow[] {
  const picked: UserMemoryRow[] = []
  let used = 0

  for (const event of events) {
    if (picked.length >= EVENT_LIMIT) break
    if (used + event.content.length > budget) continue
    picked.push(event)
    used += event.content.length
  }

  return picked
}

/* ------------------------------------------------------------------ *
 * ③ 注入
 * ------------------------------------------------------------------ */

/**
 * 事件的时间前缀。
 *
 * 三级兜底，最后一级是**必须有的**：解析不出"事发生在何时"，
 * 至少还有"用户何时说的"。没有它，三个月前那条"正在准备考研"会光秃秃地
 * 和今天的"已放弃考研"并列出现 —— 模型看到的是两个矛盾的前提，
 * 而不是一条时间线。
 */
function eventTimeLabel(event: UserMemoryRow): string {
  if (event.occurredAt) return `[${String(event.occurredAt).slice(0, 10)}] `
  if (event.occurredHint) return `[${event.occurredHint}] `
  return `[${String(event.createdAt).slice(0, 10)} 提到] `
}

/** 主观感受在注入时**必须带标记** —— 这是防止偏差被强化的关键 */
function assertionSuffix(memory: UserMemoryRow): string {
  return memory.assertion === 'perception' ? ' 〔用户的主观感受〕' : ''
}

export function formatMemoryContext(recalled: RecalledMemory): string {
  const { beliefs, changes, events } = recalled
  if (beliefs.length === 0 && changes.length === 0 && events.length === 0) return ''

  const sections: string[] = []

  if (beliefs.length > 0) {
    const grouped = new Map<MemoryCategory, UserMemoryRow[]>()
    for (const belief of beliefs) {
      const list = grouped.get(belief.category) ?? []
      list.push(belief)
      grouped.set(belief.category, list)
    }
    const lines = [...grouped].map(
      ([category, items]) =>
        `【${CATEGORY_LABELS[category]}】\n` +
        items.map((item) => `- ${item.content}${assertionSuffix(item)}`).join('\n'),
    )
    sections.push(lines.join('\n'))
  }

  if (changes.length > 0) {
    // 变化单独成段：这是咨询里最有价值的素材，混在"长期认知"里就看不见了
    const lines = changes.map(
      ({ current, previous }) =>
        `- ${current.content}${assertionSuffix(current)}\n  （此前是：${previous.content}）`,
    )
    sections.push(`【出现过的变化】\n${lines.join('\n')}`)
  }

  if (events.length > 0) {
    const lines = events.map((event) => `- ${eventTimeLabel(event)}${event.content}`)
    sections.push(`【近期提到的事】\n${lines.join('\n')}`)
  }

  return [
    '以下是你此前了解到的关于这位用户的信息，作为回应的背景：',
    '',
    sections.join('\n\n'),
    '',
    '使用要求：',
    '1. 当作背景自然使用，不要逐条复述，也不要刻意说"我记得你说过…"',
    '2. 标着〔用户的主观感受〕的内容是**用户自己的判断**，不是客观事实，不要当结论陈述',
    '3. 用户这次没有提到的内容，不要主动挑起来说 —— 尤其是涉及隐私的部分',
    '4. 如果这些信息和用户当下说的对不上，以用户现在说的为准',
  ].join('\n')
}

/* ------------------------------------------------------------------ *
 * 编排
 * ------------------------------------------------------------------ */

/**
 * 完整走一遍读取三小步。
 * 任何异常都返回 null —— 没有记忆也要能正常对话，这是底线。
 */
export async function recallMemories(userId: number): Promise<RecalledMemory | null> {
  try {
    const { beliefs, events } = await retrieveMemories(userId)
    if (beliefs.length === 0 && events.length === 0) return null

    const selectedBeliefs = selectBeliefs(beliefs)

    // 查演化链：哪些认知是"取代了前一条"而来的
    const predecessors = await listPredecessors(selectedBeliefs.map((belief) => belief.id))
    const changes = selectedBeliefs
      .map((current) => ({ current, previous: predecessors.get(current.id) }))
      .filter(
        (item): item is { current: UserMemoryRow; previous: UserMemoryRow } =>
          item.previous !== undefined &&
          // 同一类的事才算"变化"。跨类的配对几乎都是归纳时判错了动作，
          // 呈现出来只会让人困惑（"放弃考研"的前身怎么会是"母亲只关注成绩"）。
          // 宁可少呈现一条变化，也不要给出一对读不通的。
          item.previous.category === item.current.category,
      )

    const selectedEvents = selectEvents(events)

    // 记下"这些记忆这次被用到了" —— 维护阶段判断"长时间不用"全靠它。
    // 不 await：这是记账，失败也不该影响这次回答
    void markUsed([
      ...selectedBeliefs.map((belief) => belief.id),
      ...selectedEvents.map((event) => event.id),
    ]).catch((error) => {
      console.warn(
        `[memory] 记录使用时间失败: ${error instanceof Error ? error.message : String(error)}`,
      )
    })

    return { beliefs: selectedBeliefs, changes, events: selectedEvents }
  } catch (error) {
    console.warn(
      `[memory] 读取失败，本次不注入记忆: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }
}
