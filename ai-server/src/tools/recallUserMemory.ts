import { recallMemories, type RecalledMemory } from '../memory/recall.js'
import { CATEGORY_LABELS, MEMORY_CATEGORIES, type MemoryCategory } from '../memory/types.js'
import type { Tool } from './types.js'

/**
 * 工具结果专用的格式：**只给数据，不给"使用要求"**。
 *
 * 一开始我图省事复用了 `formatMemoryContext()`，结果踩了坑：
 * 那个函数的输出末尾带着"不要逐条复述""不要主动挑起用户没提到的内容"这类**元指令** ——
 * 它们是写给 system 消息的，放在**工具结果**里，模型会把它当成对自己的约束，
 * 于是明明查到了"用户叫小明"，它却回答说"我们好像还没聊到过你的名字"。
 *
 * 两处的定位根本不同：
 *   system 消息 —— 背景，要求"自然融入、别主动提"
 *   工具结果   —— 数据，就是用户要的答案，要如实汇报
 * 所以宁可让两边各写一份格式化，也不要共用。
 */
function formatForTool(recalled: RecalledMemory): string {
  const sections: string[] = []

  if (recalled.beliefs.length > 0) {
    const lines = recalled.beliefs.map(
      (belief) =>
        `- ${belief.content}${belief.assertion === 'perception' ? '（这是用户的主观感受）' : ''}`,
    )
    sections.push(`【长期了解】\n${lines.join('\n')}`)
  }

  if (recalled.changes.length > 0) {
    const lines = recalled.changes.map(
      ({ current, previous }) => `- ${current.content}\n  （此前是：${previous.content}）`,
    )
    sections.push(`【出现过的变化】\n${lines.join('\n')}`)
  }

  if (recalled.events.length > 0) {
    const lines = recalled.events.map((event) => {
      const when = event.occurredAt ?? event.occurredHint ?? String(event.createdAt).slice(0, 10)
      return `- [${when}] ${event.content}`
    })
    sections.push(`【最近提到的事】\n${lines.join('\n')}`)
  }

  return sections.join('\n\n')
}

/**
 * 回忆工具：查系统此前记下的关于这位用户的信息。
 *
 * 为什么记忆已经自动注入了，还需要这个工具：
 * 自动注入是读取阶段**按重要性和分类配额挑几条**，是有限的一小段；
 * 而用户可能明确问"我以前说过什么""你还记得我叫什么吗"——
 * 这时候他要问的那条可能恰好没被挑中。
 * 让模型能主动查一次全量，比把全部记忆常驻在上下文里便宜得多。
 */
export const recallUserMemoryTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'recall_user_memory',
      description: [
        '查询系统此前记录下来的关于这位用户的信息。',
        '覆盖：身份背景、重要的人、目标与计划、反复出现的困扰、稳定偏好，以及最近提到过的事。',
        '当用户问及"我以前说过什么""你还记得吗""我叫什么""我之前提到过的…"，',
        '或需要确认某个既往事实时使用。',
        '如果用户只是在聊当下的感受，不要调用 —— 上下文里已经有你需要的背景了。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: MEMORY_CATEGORIES,
            description:
              '只查某一类，留空则返回全部。可选值：' +
              MEMORY_CATEGORIES.map((key) => `${key}（${CATEGORY_LABELS[key]}）`).join('、') +
              '。**不确定该归哪一类时就不要传** —— 类别猜错会漏掉真正想问的信息，' +
              '不传的话一次就能拿到全部。',
          },
        },
      },
    },
  },

  async execute(args, context) {
    const recalled = await recallMemories(context.userId)
    if (!recalled) return '目前没有关于这位用户的任何记录。'

    const filter = typeof args.category === 'string' ? args.category.trim() : ''
    if (!filter) {
      return formatForTool(recalled) || '目前没有关于这位用户的任何记录。'
    }

    if (!MEMORY_CATEGORIES.includes(filter as MemoryCategory)) {
      return `没有「${filter}」这个分类。可用分类：${MEMORY_CATEGORIES.join('、')}`
    }

    const category = filter as MemoryCategory
    const text = formatForTool({
      beliefs: recalled.beliefs.filter((belief) => belief.category === category),
      changes: recalled.changes.filter((item) => item.current.category === category),
      events: recalled.events.filter((event) => event.category === category),
    })

    // 分类查不到东西时要明确说"这一类是空的"，而不是笼统的"没有记录"——
    // 模型据此才能决定要不要换个类别再查一次
    return text || `「${CATEGORY_LABELS[category]}」这一类下没有查到记录。`
  },
}
