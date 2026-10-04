/**
 * 把中文相对时间说法解析成绝对日期。
 *
 * 为什么用规则而不是让模型直接给日期：**LLM 算日期不可靠**。
 * 问它"上个月是几月"，它会自信地算错。而规则是确定的、可测的、可解释的。
 *
 * 解析不出来的（"最近""这段时间"）返回 null，但原说法会另存到 `occurred_hint` ——
 * 读取时照样能把"你上个月说…"这句话原样呈现出来，信息一点不丢。
 *
 * 两个容易踩的点：
 *   ① 中文数字要单独处理 —— "两周前"里的"两"不是阿拉伯数字，`\d` 匹配不到
 *   ② 规则顺序会互相抢 —— "3月15日"是日期，但"持续3个月"是时长，
 *      时长那条如果放太前，会把日期也吃掉
 */

const DAY_MS = 24 * 60 * 60 * 1000

const CN_NUMBERS: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
}

/** 匹配阿拉伯数字或简单中文数字（支持到 99：十五 / 二十 / 二十五） */
const NUM = '([0-9一二三四五六七八九十两]+)'

function parseNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text)
  if (text === '十') return 10

  const tenIndex = text.indexOf('十')
  if (tenIndex >= 0) {
    const tens = tenIndex === 0 ? 1 : (CN_NUMBERS[text[tenIndex - 1]] ?? 0)
    const ones = tenIndex === text.length - 1 ? 0 : (CN_NUMBERS[text[tenIndex + 1]] ?? 0)
    return tens * 10 + ones
  }
  return CN_NUMBERS[text] ?? Number.NaN
}

function format(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function daysAgo(reference: Date, days: number): string {
  return format(new Date(reference.getTime() - days * DAY_MS))
}

/**
 * @param hint 用户原话里的时间说法，如「上个月」「两周前」「3月15日」
 * @param reference 对话发生的时间（以此为基准往前推）
 * @returns YYYY-MM-DD；无法确定时返回 null
 */
export function resolveTimeHint(hint: string | null | undefined, reference: Date): string | null {
  if (!hint) return null
  const text = hint.trim()
  if (!text) return null

  // 注意：这里**没有**把"最近/这段时间"提前拦掉——
  // "最近两周"其实算得出来（起点是两周前）。真正算不出的是"最近"单独出现、
  // 或者"这段时间"这种没有边界的说法，它们走到函数末尾自然返回 null。
  let match: RegExpMatchArray | null

  // ---- 几天以内 ----
  if (/前天/.test(text)) return daysAgo(reference, 2)
  if (/昨天|昨晚|昨儿/.test(text)) return daysAgo(reference, 1)
  if (/今天|今早|今晚|刚刚|刚才|目前|现在|眼下/.test(text)) return format(reference)

  if ((match = text.match(new RegExp(`${NUM}\\s*天(?:前|以前)`)))) {
    return daysAgo(reference, parseNumber(match[1]))
  }

  // ---- 周 ----
  if (/上周|上星期/.test(text)) return daysAgo(reference, 7)
  if ((match = text.match(new RegExp(`${NUM}\\s*(?:个)?周(?:前|以前)?`)))) {
    return daysAgo(reference, parseNumber(match[1]) * 7)
  }

  // ---- 半个月（"半"不是数字，单独处理） ----
  if (/半个月(?:前|以前)?/.test(text)) return daysAgo(reference, 15)

  // ---- 月 ----
  if (/上个月|上月/.test(text)) {
    const date = new Date(reference)
    date.setMonth(date.getMonth() - 1)
    return format(date)
  }
  if ((match = text.match(new RegExp(`${NUM}\\s*(?:个)?月(?:前|以前)`)))) {
    const date = new Date(reference)
    date.setMonth(date.getMonth() - parseNumber(match[1]))
    return format(date)
  }

  if (/去年/.test(text)) {
    const date = new Date(reference)
    date.setFullYear(date.getFullYear() - 1)
    return format(date)
  }

  // ---- 具体日期：必须排在"持续 N 个月"之前，否则"3月15日"会被当成时长 ----
  if ((match = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*[日号])?/))) {
    return format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3] ?? 1)))
  }

  // 3月15日 / 3月 —— 不带年份时取最近一次过去的同月同日
  // （现在 10 月说"3月"指今年 3 月；说"12月"指去年 12 月）
  if ((match = text.match(/(\d{1,2})\s*月(?:\s*(\d{1,2})\s*[日号])?/))) {
    const month = Number(match[1]) - 1
    const day = Number(match[2] ?? 1)
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      let year = reference.getFullYear()
      if (month > reference.getMonth()) year -= 1
      return format(new Date(year, month, day))
    }
  }

  // ---- "持续了 N 个月"：说的是跨度不是时间点，起点按今天往前推 ----
  // 放在最后：它太宽泛，前面那些更精确的规则要先有机会匹配
  if ((match = text.match(new RegExp(`(?:持续|已经|快|将近)?\\s*${NUM}\\s*(?:个)?月(?:了)?`)))) {
    const date = new Date(reference)
    date.setMonth(date.getMonth() - parseNumber(match[1]))
    return format(date)
  }

  return null
}
