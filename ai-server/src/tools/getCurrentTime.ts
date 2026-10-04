import type { Tool } from './types.js'

/**
 * 日期时间工具。
 *
 * 一个容易被忽略的事实：**模型不知道"现在"是几点**。
 * 它的训练数据有截止时间，也拿不到运行时的时钟。所以问它"今天几号""这周几"，
 * 它要么瞎猜，要么用训练数据里的某个日期 —— 而用户很难察觉这个数是错的。
 * 但只要能读到当地的"今天"，它就能自然地问你一句"今晚睡得怎么样"。
 */

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function formatDateTime(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export const getCurrentTimeTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_current_time',
      description: [
        '查询当前的日期、星期、时间，或者计算某个具体日期是星期几、距离今天还有多少天。',
        '当用户问"今天几号""现在几点""这周几""离某个日子还有多久"，',
        '或者你需要知道当下的时间才能回应时使用（例如判断"最近"是多久之前）。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            description: '要查的具体日期，格式 YYYY-MM-DD。留空则返回当前时间。',
          },
        },
      },
    },
  },

  async execute(args) {
    const now = new Date()
    const target = typeof args.date === 'string' ? args.date.trim() : ''

    if (!target) {
      return [
        `现在：${formatDateTime(now)}`,
        `星期：${WEEKDAYS[now.getDay()]}`,
      ].join('\n')
    }

    // 只接受 YYYY-MM-DD，不接受"下周三"这类相对说法 —— 那是模型该自己换算的
    if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(target)) {
      return `看不懂日期「${target}」，请用 YYYY-MM-DD 格式（例如 2026-12-31）。`
    }

    const [year, month, day] = target.split('-').map(Number)
    const parsed = new Date(year, month - 1, day)

    // **必须回读校验**：`new Date(2026, 1, 30)` 不会报错，
    // 而是静默溢出成 3 月 2 日 —— 只判断 isNaN 根本拦不住这种"看起来正常的错日期"。
    // 把年月日取回来跟输入比一遍，才能确认这一天真的存在。
    if (
      parsed.getFullYear() !== year ||
      parsed.getMonth() !== month - 1 ||
      parsed.getDate() !== day
    ) {
      return `「${target}」不是一个真实存在的日期，请检查月份和日期。`
    }

    // 按天算差值，用两个"当天零点"相减 —— 直接相减会把时分秒也算进去，得出 0.6 天这种怪数
    const diffDays = Math.round(
      (startOfDay(parsed).getTime() - startOfDay(now).getTime()) / 86_400_000,
    )

    const distance =
      diffDays === 0
        ? '就是今天'
        : diffDays > 0
          ? `距今还有 ${diffDays} 天`
          : `距今已过去 ${-diffDays} 天`

    return `${target} 是${WEEKDAYS[parsed.getDay()]}，${distance}`
  },
}
