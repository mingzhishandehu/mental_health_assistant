import { config } from '../config.js'
import { HttpError, withRetry } from '../utils/retry.js'
import { DUPLICATE_THRESHOLD, similarity } from './similarity.js'
import { resolveTimeHint } from './timeHint.js'
import {
  CATEGORY_LABELS,
  MEMORY_CATEGORIES,
  type CapturedEvent,
  type MemoryAssertion,
  type MemoryCategory,
} from './types.js'

/**
 * 捕获：从用户刚说的这句话里，抽出**值得记下来的事**（episodic 轨）。
 *
 * 捕获只产出"事件"，不产出"结论" —— 归纳成稳定特征是下一步（consolidate）的活。
 * 这个分工很重要：事件保真（发生过什么），结论保用（该怎么理解这个人）。
 * 混在一起做，模型会倾向于直接下判断，而判断一旦错了就无从回溯。
 *
 * v1 的三个教训都写进了提示词：
 *   ① 幻觉 —— 原话没提母亲，它却写了"母亲表示担忧"
 *   ② 主观当客观 —— 原话"我妈总说我不够努力"是用户的感受，被写成"母亲经常批评他"这样的客观陈述
 *   ③ 自主加戏 —— 它在结果里附了"（注：…）"这种思考过程
 */

const CAPTURE_TIMEOUT_MS = 15_000
/** 一次最多记几条，防止模型一口气吐十几条把库灌满 */
const MAX_EVENTS_PER_TURN = 5

const CATEGORY_HINT = MEMORY_CATEGORIES.map((key) => `${key}(${CATEGORY_LABELS[key]})`).join(' / ')

const SYSTEM_PROMPT = [
  '你是心理咨询的记录助手。从用户刚说的这句话里，抽出值得记下来的事。',
  '',
  '【最重要的一条：分清事实和感受】',
  '每条记录都要标明，这是用户陈述的客观事实，还是用户的主观感受 —— 这两者绝不能混。',
  '注意是**每条单独判断**：同一句话里，"我压力很大"是感受，"我两周没睡好"是事实。',
  '  fact       —— 用户明确陈述的客观事实',
  '                原话"我有个弟弟" → 写成"用户有个弟弟"',
  '  perception —— 用户的判断、感受、归因。必须写成"用户认为…/用户感到…"的形式',
  '                原话"我妈只在乎我的成绩" → 写成"用户认为母亲只在意他的成绩"',
  '                绝不能写成"母亲只在意成绩" —— 那等于把用户的感受说成了客观结论',
  '',
  '【第二条：一件事一条，不要合并】',
  '用户一句话里可能说了好几件事，每件事单独一行。',
  '合并成一条会让时间和性质互相串掉。',
  '**尤其是事实和感受混在同一句话里时，必须拆成两条** —— 否则整条会被标成同一个性质。',
  '  输入：我不想考研了，最近两周总是凌晨三四点就醒',
  '  输出两行：',
  '    fact|concern|0.8|-|用户表示不想考研了',
  '    fact|concern|0.7|最近两周|用户提到凌晨三四点会醒',
  '  输入：我感觉压力好大，最近两周总是凌晨三四点就醒',
  '  输出两行（一条感受、一条事实，不能合并成一条）：',
  '    perception|concern|0.7|-|用户感到压力很大',
  '    fact|concern|0.7|最近两周|用户提到凌晨三四点会醒',
  '注意"每件事一条"针对的是不同的几件事；同一件事换个说法讲，不要写成两条。',
  '',
  '【第三条：不要输出你的推断】',
  '原话没有说的，一个字都不要加。你推测出的原因、动机、状态，一律不写。',
  '原话没提到家人，就不要写家人怎么想。',
  '',
  '【第四条：只输出结果行】',
  '不要任何解释、备注、思考过程，不要写"（注：…）"，不要在结果前面加"输出："。',
  '每行只能有五个字段，内容里不要再出现竖线。',
  '',
  '【时间】',
  '原话里提到的时间（"上个月""最近两周""这几天"）必须写进时间字段，',
  '**不要把它留在内容里** —— 时间留在内容里，后面就排不出时间线了，',
  '而"你上个月说…"这种问句全靠它。没提到时间才写 -',
  '',
  '【输出格式】每行一条，五个字段用竖线分隔：',
  '断言|类别|重要性|时间说法|内容',
  '  断言：fact 或 perception',
  `  类别：${CATEGORY_HINT}`,
  '  重要性：0~1 之间，**按下面四档给，不要自己发明区间**：',
  '    0.80~1.00 —— 核心长期信息：身份、重要的人、长期目标',
  '    0.50~0.79 —— 持续存在的：反复出现的困扰、稳定的偏好',
  '    0.30~0.49 —— 说不准以后有没有用的一般信息',
  '    低于 0.30 —— 一次性的、或者只是当下问一句，这一条不要输出',
  '  时间说法：原话里的时间词，没有就写 -',
  '  内容：一句陈述句，是对原话的提炼，不是照抄',
  '',
  '一条值得记的都没有，就只输出「无」。',
  '',
  '【示例】',
  '输入：我打算考研，目标是本校，现在大三',
  '输出：fact|goal|0.9|-|用户大三，正在准备考研，目标院校是本校',
  '',
  '输入：我妈只在乎我的成绩，根本不管我累不累',
  '输出：perception|relationship|0.8|-|用户认为母亲只在意他的成绩，不关心他的感受',
  '',
  '输入：最近两周总是凌晨三四点就醒了',
  '输出：fact|concern|0.7|最近两周|用户提到凌晨三四点会醒',
  '',
  '输入：今天有点累',
  '输出：无',
].join('\n')

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0.5
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100))
}

function dedupe(events: CapturedEvent[]): CapturedEvent[] {
  const kept: CapturedEvent[] = []

  for (const event of events) {
    const index = kept.findIndex(
      (item) => similarity(item.content, event.content) >= DUPLICATE_THRESHOLD,
    )
    if (index === -1) {
      kept.push(event)
      continue
    }
    const existing = kept[index]
    const better =
      event.score > existing.score ||
      (event.score === existing.score && event.content.length > existing.content.length)
    const winner = better ? { ...event } : { ...existing }
    // 主观标记**往保守方向合并**：两条里只要有一条是 perception，结果就是 perception。
    // 理由和下面解析时的默认值一样 —— 把感受说成事实的代价，远大于把事实说成感受。
    if (existing.assertion === 'perception' || event.assertion === 'perception') {
      winner.assertion = 'perception'
    }
    kept[index] = winner
  }

  return kept
}

/** 解析模型输出。宁可丢掉格式不对的行，也不要解析出半条错记忆 */
export function parseCapturedEvents(raw: string, reference: Date): CapturedEvent[] {
  const events: CapturedEvent[] = []

  for (const line of raw.split('\n')) {
    const trimmed = line.trim().replace(/^[-*\d.、\s]+/, '')
    if (!trimmed || trimmed === '无' || trimmed.toLowerCase() === 'none') continue

    const parts = trimmed.split('|').map((part) => part.trim())
    if (parts.length < 5) {
      console.warn(`[memory] 跳过格式不对的一行: ${trimmed.slice(0, 60)}`)
      continue
    }

    const [assertionRaw, categoryRaw, scoreRaw, hintRaw, ...rest] = parts
    const content = rest.join('|').trim()
    if (!content) continue

    let assertion = assertionRaw as MemoryAssertion
    if (assertion !== 'fact' && assertion !== 'perception') {
      // 认不出时**保守地当成 perception**，这个默认方向是刻意选的：
      // 把事实误标成感受，最坏是模型多说一句"你觉得"—— 只是啰嗦；
      // 把感受误标成事实，会变成系统的客观结论说出来 —— 那是会伤人的。
      // 两种错误的代价不对称，所以默认值也不该中立。
      console.warn(`[memory] 无法识别的断言类型「${assertionRaw}」，按 perception 保守处理`)
      assertion = 'perception'
    }

    let category = categoryRaw as MemoryCategory
    if (!MEMORY_CATEGORIES.includes(category)) {
      console.warn(`[memory] 未知分类「${categoryRaw}」，按 fact 处理`)
      category = 'fact'
    }

    const score = clampScore(Number(scoreRaw))
    if (score < config.memory.minScore) continue // 一次性信息不进长期记忆

    const occurredHint = hintRaw && hintRaw !== '-' ? hintRaw : null

    events.push({
      content: content.slice(0, 500),
      assertion,
      category,
      score,
      occurredHint,
      occurredAt: resolveTimeHint(occurredHint, reference),
    })
  }

  return dedupe(events).slice(0, MAX_EVENTS_PER_TURN)
}

/**
 * 捕获用户这句话里的事件。
 * 任何异常都返回空数组 —— 记忆抽取失败不该让对话出错。
 */
export async function captureEvents(input: {
  userMessage: string
  /** 最近几轮的对话，帮助理解指代 */
  recentContext?: string
  /** 对话发生的时间，作为相对时间解析的基准 */
  reference?: Date
}): Promise<CapturedEvent[]> {
  if (!config.memory.apiKey) return []

  const reference = input.reference ?? new Date()
  const userContent = input.recentContext
    ? `最近几轮对话：\n${input.recentContext}\n\n用户最新说的一句：${input.userMessage}`
    : `用户说的一句话：${input.userMessage}`

  try {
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
              { role: 'user', content: userContent },
            ],
            temperature: 0,
            max_tokens: 400,
          }),
          signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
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
      { label: '记忆捕获', attempts: 2 },
    )

    return parseCapturedEvents(raw, reference)
  } catch (error) {
    console.warn(
      `[memory] 捕获失败，本次不写记忆: ${error instanceof Error ? error.message : String(error)}`,
    )
    return []
  }
}
