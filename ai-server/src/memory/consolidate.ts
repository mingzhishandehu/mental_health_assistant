import { config } from '../config.js'
import { execute, query } from '../db.js'
import { HttpError, withRetry } from '../utils/retry.js'
import { SAME_MEANING_THRESHOLD, similarity } from './similarity.js'
import { listActiveBeliefs, listByIds } from './store.js'
import {
  CATEGORY_LABELS,
  MEMORY_CATEGORIES,
  type MemoryAssertion,
  type MemoryCategory,
  type UserMemoryRow,
} from './types.js'

/**
 * 归纳与消解：把新发生的事，合并进"对这个人的认识"里。
 *
 * 这是 v2 才有的东西。v1 只是把每条记忆独立存进去，于是：
 *   - 前后矛盾的两条会同时存在，模型随机挑一条
 *   - "用户 3 月想考研、9 月不想考了"这种变化完全丢失
 *
 * 四个动作，**refine 和 supersede 的区别是整个模块的关键**：
 *
 *   reinforce —— 同一件事又被提到，没有变化。只累加提及次数
 *   refine    —— 旧的认识说得不够准。**替换掉它**（旧的丢弃，因为它本来就不对）
 *   supersede —— 旧的认识曾经是对的，现在情况变了。**保留旧的**，新建一条，串成演化链
 *   unrelated —— 无关，不动
 *
 * 把 refine 和 supersede 混为一谈，就会丢掉"变化"这个信息本身 ——
 * 而咨询里"你之前想考研，现在不想了，中间发生了什么"恰恰是核心素材。
 */

const CONSOLIDATE_TIMEOUT_MS = 20_000
/** 一次最多归纳出几条新认识 */
const MAX_NEW_BELIEFS = 3

const CATEGORY_HINT = MEMORY_CATEGORIES.map((key) => `${key}(${CATEGORY_LABELS[key]})`).join(' / ')

/**
 * 提示词刻意写得短、命令式。
 *
 * 上一版写了很多"为什么不能这样"的论述（"那等于替他确认了一个判断，
 * 而这个判断会变成系统的已知事实…"），结果模型开始**讨论这些规则**，
 * 输出一堆"第二条新事实属于…故独立新增"的思考，一条结构化结果都没给。
 * 规则要短，理由留给人看，不要写进提示词。
 */
const SYSTEM_PROMPT = [
  '你在维护一份关于某位来访者的长期记录。',
  '下面是"已有的认识"和"他新说的事"，判断两者的关系。',
  '',
  '每个已有认识选一个动作：',
  '  编号|动作|断言|新的表述',
  '    动作：reinforce（没变化）/ refine（旧说法不准，换掉）/ supersede（情况变了）/ unrelated',
  '    断言：fact 或 perception；reinforce 和 unrelated 时写 -',
  '    新的表述：refine 和 supersede 必须写，其余写 -',
  '',
  'refine 与 supersede 的区别：',
  '  refine：旧认识本身就不准 → 换掉它',
  '  supersede：旧认识当时是对的，是事情变了 → 旧的保留，另记一条新的',
  '',
  '新事实里如果有"已有认识完全没覆盖"的稳定特征，再新增一条：',
  `  new|断言|类别|重要性|内容`,
  `    类别取：${CATEGORY_HINT}`,
  // 和 capture 那边的四档对齐：写进长期认知的门槛本来就该高一点，
  // 低于 0.3 的连事件都存不下来，更不该升格成"对这个人的认识"
  '    重要性 0~1：0.80 以上核心长期信息，0.50~0.79 持续存在的，低于 0.30 不要新增',
  '',
  '硬规则：',
  '- 主语永远是用户。"我妈只在乎成绩"写成"用户认为母亲只关注成绩"，',
  '  不能写成"母亲只关注成绩"。',
  '- 断言按新的表述本身判断，不要照抄来源事件的断言。',
  '- 内容里不能出现"表明""说明""可能""因此""这意味着"这类推断词。',
  '- 只做合并和精简，不解读、不推断、不给建议。',
  '- 最多新增 1 条。',
  '- 只输出结果行，不要解释、备注、思考过程。',
  '',
  '示例：',
  '已有认识：',
  '  1. 用户正在准备考研（fact）',
  '新事实：',
  '  - 用户说不想考研了，压力太大',
  '输出：',
  '  1|supersede|fact|用户已放弃考研，原因是复习压力过大',
  '  new|perception|concern|0.7|用户感到考研压力大到难以承受',
].join('\n')

interface BeliefAction {
  index: number
  action: 'reinforce' | 'refine' | 'supersede' | 'unrelated'
  assertion: MemoryAssertion | null
  content: string | null
}

interface NewBelief {
  assertion: MemoryAssertion
  category: MemoryCategory
  score: number
  content: string
}

const VALID_ACTIONS = ['reinforce', 'refine', 'supersede', 'unrelated'] as const

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0.5
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100))
}

export function parseConsolidation(raw: string): {
  actions: BeliefAction[]
  additions: NewBelief[]
} {
  const actions: BeliefAction[] = []
  const additions: NewBelief[] = []

  for (const line of raw.split('\n')) {
    const trimmed = line.trim().replace(/^[-*\s]+/, '')
    if (!trimmed || trimmed === '无') continue

    const parts = trimmed.split('|').map((part) => part.trim())

    // 模型有时会给 new 行也加上编号（"1|new|fact|0.8|…"），
    // 所以不能只看第一个字段，要找出 "new" 出现在哪一位 —— 宽容解析比严格报错有用
    const newIndex = parts.findIndex((part) => part.toLowerCase() === 'new')
    if (newIndex >= 0) {
      const fields = parts.slice(newIndex + 1)
      if (fields.length < 4) {
        console.warn(`[memory] 跳过格式不对的新增行: ${trimmed.slice(0, 60)}`)
        continue
      }
      const [assertionRaw, categoryRaw, scoreRaw, ...rest] = fields
      const content = rest.join('|').trim()
      if (!content) continue

      const category = MEMORY_CATEGORIES.includes(categoryRaw as MemoryCategory)
        ? (categoryRaw as MemoryCategory)
        : 'fact'
      additions.push({
        // 新增认知时同样保守：认不出断言类型就按 perception 处理
        assertion: assertionRaw === 'fact' ? 'fact' : 'perception',
        category,
        score: clampScore(Number(scoreRaw)),
        content: content.slice(0, 500),
      })
      continue
    }

    const index = Number(parts[0])
    const action = parts[1] as BeliefAction['action']
    if (!Number.isInteger(index) || !VALID_ACTIONS.includes(action)) {
      console.warn(`[memory] 跳过无法理解的一行: ${trimmed.slice(0, 60)}`)
      continue
    }

    const assertionRaw = parts[2]
    const content = parts.slice(3).join('|').trim()
    actions.push({
      index,
      action,
      assertion:
        assertionRaw === 'fact' || assertionRaw === 'perception' ? assertionRaw : null,
      content: content && content !== '-' ? content.slice(0, 500) : null,
    })
  }

  return { actions, additions: additions.slice(0, MAX_NEW_BELIEFS) }
}

export interface ConsolidateResult {
  /** 新归纳出的认识条数 */
  created: number
  reinforced: number
  refined: number
  superseded: number
}

/** 写入一条新的语义认知，返回它的 id */
async function insertBelief(
  userId: number,
  belief: {
    content: string
    assertion: MemoryAssertion
    category: MemoryCategory
    score: number
    sourceIds: number[]
  },
  conversationId?: string,
): Promise<number> {
  const result = await execute(
    'INSERT INTO `user_memory` ' +
    '(user_id, track, content, assertion, category, score, source_ids, source_conversation_id) ' +
    'VALUES (?,?,?,?,?,?,?,?) ' +
    // 撞上唯一键（同一用户已经有字面相同的认知）时累加提及次数，不算错
    'ON DUPLICATE KEY UPDATE mention_count = mention_count + 1',
    [
      userId,
      'semantic',
      belief.content,
      belief.assertion,
      belief.category,
      belief.score,
      belief.sourceIds.join(','),
      conversationId ?? null,
    ],
  )
  if (result.insertId) return result.insertId

  // 走的是 ON DUPLICATE 分支，取回已有那条的 id
  const existing = await query<{ id: number }>(
    'SELECT id FROM `user_memory` WHERE user_id = ? AND track = ? AND content = ?',
    [userId, 'semantic', belief.content],
  )
  return Number(existing[0]?.id ?? 0)
}

/**
 * 把新事件合并进对该用户的已有认识。
 * 任何异常都不抛出 —— 归纳失败不该影响已经写入的事件，也不该影响对话。
 */
export async function consolidateMemories(
  userId: number,
  eventIds: number[],
  conversationId?: string,
): Promise<ConsolidateResult> {
  const result: ConsolidateResult = { created: 0, reinforced: 0, refined: 0, superseded: 0 }

  if (eventIds.length === 0 || !config.memory.apiKey) return result

  try {
    const events = await listByIds(eventIds)
    if (events.length === 0) return result

    // 只把**够重要**的事件喂给模型去归纳。
    // 写入门槛（0.15）刻意比这里低，所以库里会攒下一些"先记着"的低分事件 ——
    // 它们留着当记录没问题，但不该参与"形成对这个人的认识"，
    // 否则"今天有点累"这类噪声会把认知带偏。
    const significant = events.filter((event) => event.score >= config.memory.beliefMinScore)
    if (significant.length === 0) {
      console.log(
        `[memory] 这轮 ${events.length} 条事件分数都不够，不参与归纳（它们仍会作为记录留在库里）`,
      )
      return result
    }
    if (significant.length < events.length) {
      console.log(`[memory] ${events.length - significant.length} 条低分事件不参与归纳`)
    }

    const beliefs = await listActiveBeliefs(userId)

    const beliefLines = beliefs.length
      ? beliefs.map((belief, i) => `${i + 1}. ${belief.content}（${belief.assertion}）`).join('\n')
      : '（暂无）'

    const eventLines = significant
      .map((event) => {
        const when = event.occurredHint ? `[${event.occurredHint}] ` : ''
        // 主观的条目在提示词里就标出来，避免模型把它当成客观事实去比对
        const tag = event.assertion === 'perception' ? '（用户的主观感受）' : '（用户陈述的事实）'
        return `- ${when}${event.content}${tag}`
      })
      .join('\n')

    const raw = await withRetry(
      async () => {
        const response = await fetch(`${config.memory.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.memory.apiKey}`,
          },
          body: JSON.stringify({
            model: config.memory.model,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              {
                role: 'user',
                content: `已有认识：\n${beliefLines}\n\n用户新说的事：\n${eventLines}\n\n输出：`,
              },
            ],
            temperature: 0,
            max_tokens: 500,
          }),
          signal: AbortSignal.timeout(CONSOLIDATE_TIMEOUT_MS),
        })

        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          throw new HttpError(`HTTP ${response.status} ${detail.slice(0, 200)}`, response.status)
        }
        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>
        }
        return json.choices?.[0]?.message?.content ?? ''
      },
      { label: '记忆归纳', attempts: 2 },
    )

    const { actions, additions } = parseConsolidation(raw)
    /** 分类兜底时的参照：这些事件本身属于哪几类 */
    const eventCategories = new Set(events.map((event) => event.category))

    for (const action of actions) {
      const target = beliefs[action.index - 1]
      if (!target) {
        console.warn(`[memory] 归纳结果里引用了不存在的编号 ${action.index}`)
        continue
      }

      if (action.action === 'reinforce') {
        await execute(
          'UPDATE `user_memory` SET mention_count = mention_count + 1 WHERE id = ?',
          [target.id],
        )
        result.reinforced++
        continue
      }

      const nextContent = action.content
      if (!nextContent || nextContent === target.content) continue

      const outcome = await applyNewWording(
        userId,
        target,
        nextContent,
        action.assertion,
        eventIds,
        action.action,
        conversationId,
      )
      if (outcome === 'refined') result.refined++
      else if (outcome === 'superseded') result.superseded++
      // unrelated 落到这里，什么都不做
    }

    for (const addition of additions) {
      // 分类兜底：模型给新认知挑的分类，如果和触发它的事件都不沾边，就按事件里最重要的那类走。
      // 实测踩过：一条"用户提到凌晨三四点会醒"被归到了 relationship（重要的人），
      // 于是读取阶段的"分类保底"里，"重要的人"这个名额被一个睡眠问题占了，
      // 真正的家人信息反而进不来。
      const category = eventCategories.has(addition.category)
        ? addition.category
        : dominantCategory(events)
      if (category !== addition.category) {
        console.warn(
          `[memory] 新认知的分类「${addition.category}」与来源事件不符，改用「${category}」`,
        )
      }
      const newId = await insertBelief(
        userId,
        { ...addition, category, sourceIds: eventIds },
        conversationId,
      )
      if (newId) result.created++
    }
  } catch (error) {
    console.warn(
      `[memory] 归纳失败，本次只保留事件: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  return result
}

/**
 * 用新的表述更新一条认知 —— 是"换掉它"还是"另记一条"。
 *
 * 这里有一道**确定性的后置检查**：模型说这是 supersede（情况变了），
 * 但如果新旧表述其实高度相似，那只是措辞优化，按 refine 处理。
 *
 * 实测踩过：模型把"用户感到复习压力很大，并认为母亲只关注成绩…"判成 supersede，
 * 新的表述是"用户认为母亲只关注成绩而忽视其疲惫感" —— 同一件事换了个说法，
 * 却被塞进演化链。读取时会呈现成"发生了变化（此前是：…）"，那是误导。
 */
async function applyNewWording(
  userId: number,
  target: UserMemoryRow,
  content: string,
  assertion: MemoryAssertion | null,
  eventIds: number[],
  action: 'refine' | 'supersede' | 'unrelated',
  conversationId?: string,
): Promise<'refined' | 'superseded' | 'skipped'> {
  if (action === 'unrelated') return 'skipped'

  if (action === 'refine' || similarity(content, target.content) >= SAME_MEANING_THRESHOLD) {
    return refineBelief(userId, target, content, assertion, eventIds)
  }

  // 真的是情况变了：旧的原样保留，另记一条，并在旧的那条上串出演化链
  const newId = await insertBelief(
    userId,
    {
      content,
      assertion: assertion ?? target.assertion,
      category: target.category,
      score: Math.max(target.score, 0.6),
      // 追溯链要延续：新认识来自"旧认识 + 这次的新事件"
      sourceIds: mergeIds(target.sourceIds, eventIds),
    },
    conversationId,
  )
  if (!newId) return 'skipped'

  await execute(
    'UPDATE `user_memory` SET superseded_by = ?, superseded_at = NOW() WHERE id = ?',
    [newId, target.id],
  )
  return 'superseded'
}

/** 用更准的表述替换掉旧认知 */
async function refineBelief(
  userId: number,
  target: UserMemoryRow,
  content: string,
  assertion: MemoryAssertion | null,
  eventIds: number[],
): Promise<'refined' | 'superseded'> {
  // 先看这个表述是不是已经存在，避免撞上唯一键
  const clash = await query<{ id: number }>(
    'SELECT id FROM `user_memory` WHERE user_id = ? AND track = ? AND content = ?',
    [userId, 'semantic', content],
  )
  if (clash.length > 0) {
    // 已经有更准的表述了，把旧的这条标记为被它取代
    await execute(
      'UPDATE `user_memory` SET superseded_by = ?, superseded_at = NOW() WHERE id = ?',
      [Number(clash[0].id), target.id],
    )
    return 'superseded'
  }

  await execute(
    'UPDATE `user_memory` SET content = ?, mention_count = mention_count + 1, ' +
    'assertion = ?, source_ids = ? WHERE id = ?',
    [content, assertion ?? target.assertion, appendIds(target.sourceIds, eventIds), target.id],
  )
  return 'refined'
}

/** 事件里最重要的那类 —— 分类兜底时用它 */
function dominantCategory(events: UserMemoryRow[]): MemoryCategory {
  const best = [...events].sort((a, b) => b.score - a.score)[0]
  return best?.category ?? 'fact'
}

function mergeIds(sourceIds: string | null, extra: number[]): number[] {
  const merged = new Set<number>()
  for (const part of (sourceIds ?? '').split(',')) {
    const value = Number(part)
    if (Number.isInteger(value) && value > 0) merged.add(value)
  }
  for (const value of extra) merged.add(value)
  return [...merged]
}

function appendIds(sourceIds: string | null, extra: number[]): string {
  return mergeIds(sourceIds, extra).join(',')
}
