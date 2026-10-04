import { config } from '../config.js'

/**
 * 会话情绪分析服务。
 * - 真实模式（AI_ENABLED=true 且有 Key）：调用大模型输出 JSON 分析
 * - 演示模式：基于中文心理词汇的加权规则引擎（覆盖危机、重度负面、焦虑、悲伤、愤怒、正面六大类）
 * 两种模式产出结构一致，供 /stream 回复完成后写入 consultation_session.last_emotion_analysis。
 */

export interface EmotionAnalysis {
  primaryEmotion: string
  emotionScore: number
  isNegative: boolean
  riskLevel: number
  suggestion: string
  riskDescription?: string
  improvementSuggestions: string[]
}

/** 关键词按类别加权：命中次数 × 权重累计，决定主情绪与强度 */
const LEXICON: Array<{ emotion: string; weight: number; risk: number; words: string[] }> = [
  {
    emotion: '危机', weight: 30, risk: 3,
    words: ['自杀', '想死', '不想活', '活不下去', '轻生', '了结自己', '结束生命', '结束自己',
      '割腕', '跳楼', '安眠药', '想消失', '消失算了', '生无可恋', '一了百了', '没有活着的意义', '想离开这个世界'],
  },
  {
    emotion: '绝望', weight: 18, risk: 3,
    words: ['绝望', '崩溃', '撑不下去', '熬不下去', '撑不住了', '看不到希望', '没有希望', '没有意义',
      '毫无意义', '度日如年', '行尸走肉', '废人', '活着没意思', '活着好累', '不如死了', '抑郁'],
  },
  {
    emotion: '悲伤', weight: 8, risk: 1,
    words: ['难过', '伤心', '低落', '沮丧', '失落', '委屈', '想哭', '哭了', '眼泪', '孤独', '孤单',
      '寂寞', '心情不好', '不开心', '高兴不起来', '郁闷', '消沉', '悲观', '难受'],
  },
  {
    emotion: '焦虑', weight: 7, risk: 1,
    words: ['焦虑', '紧张', '担心', '害怕', '恐惧', '不安', '心慌', '烦躁', '压力大', '压力好大',
      '失眠', '睡不着', '睡不好', '胡思乱想', '坐立不安', 'deadline', '考试', '挂科', '面试'],
  },
  {
    emotion: '疲惫', weight: 5, risk: 0,
    words: ['疲惫', '好累', '太累了', '乏力', '没力气', '没精力', '心力交瘁', '精疲力尽', '提不起劲', '麻木'],
  },
  {
    emotion: '愤怒', weight: 6, risk: 1,
    words: ['愤怒', '生气', '很气', '气死', '火大', '愤怒不已', '受不了', '讨厌', '怨恨', '烦死了'],
  },
  {
    emotion: '开心', weight: 8, risk: 0,
    words: ['开心', '高兴', '快乐', '幸福', '满足', '兴奋', '轻松', '愉快', '不错', '顺利',
      '有希望', '感恩', '感谢', '喜欢', '期待', '好消息', '进步', '做到了', '开心的一天'],
  },
]

const SUGGESTIONS: Record<string, { suggestion: string; tips: string[] }> = {
  危机: {
    suggestion: '听你说这些，我真的好心疼。你不是一个人，现在就去找一个能陪你在身边的人好吗？我一直在。',
    tips: ['现在就给信任的家人或朋友发条消息，让他们陪陪你', '心理援助热线 12356 全天都在，随时可以打过去说说话', '今晚别一个人待着，去有人的地方，或者请人来陪你'],
  },
  绝望: {
    suggestion: '听起来这段日子真的很难熬，你会觉得撑不住，不是你的错。先别急着好起来，我陪着你慢慢来。',
    tips: ['把心里最堵的那件事说给我听，说出来会轻一些', '今天只照顾好两件事就够了：好好吃饭，早点睡觉', '如果这种状态已经持续两周以上，要不要找学校心理中心或医生聊聊？'],
  },
  悲伤: {
    suggestion: '难过的时候不用假装没事，在我这里，你可以放心地难过一会儿。',
    tips: ['试着把难过写下来，或者跟我说说具体发生了什么', '做一件小小的、让自己舒服的事，比如热杯牛奶', '找一个能懂你的朋友，哪怕只是安静地待一会儿'],
  },
  焦虑: {
    suggestion: '我能感觉到你的紧绷。别急，我们先一起做几次深呼吸，慢慢来。',
    tips: ['试试 4-7-8 呼吸：吸气 4 秒、屏住 7 秒、缓缓吐气 8 秒', '把担心的事写下来，分成"我能做的"和"我管不了的"', '睡前一小时放下手机，让大脑先降降温'],
  },
  疲惫: {
    suggestion: '累到不想动的时候，就允许自己歇一会儿吧，你已经辛苦很久了。',
    tips: ['给自己半小时"什么都不做"的时间，这不算偷懒', '看看最近的睡眠是不是被压缩了，先把它补回来', '待办清单砍到只剩最重要的三件，剩下的明天再说'],
  },
  愤怒: {
    suggestion: '生气不代表你不好，它只是在提醒你：有些东西对你很重要。',
    tips: ['开口之前先默数 6 秒，让火气先过去一半', '试着说"我有点生气，因为…"，代替指责', '去快走两圈或者听点音乐，让身体先把火气撒出去'],
  },
  开心: {
    suggestion: '听你这么开心，我也跟着高兴！这样的时刻值得好好记住。',
    tips: ['把今天的开心写进情绪日记，以后难过时可以翻出来看看', '把这份好心情分享给你在乎的人吧'],
  },
  平静: {
    suggestion: '现在心绪很平稳，这样就很好。记得按时吃饭睡觉，照顾好自己呀。',
    tips: [],
  },
}

const RISK_TEXT = [
  '心绪平稳，一切如常',
  '情绪有些小波动，我会多留意你',
  '负面情绪比较明显，咱们一起想办法调节',
  '我有些担心你，请一定让身边的人或专业人员帮帮你',
]

/** 规则引擎：对若干条用户消息做加权分析（越近的消息权重越高，危机内容保持警觉） */
function analyzeByRules(userMessages: string[]): EmotionAnalysis {
  const n = userMessages.length
  // 近期权重衰减：最后一条 ×3、前一条 ×2、更早 ×1 —— 单条积极消息不会立刻抹掉危机信号，
  // 但连续积极对话能让整体情绪逐步回升
  const weightOf = (idx: number) => (idx === n - 1 ? 3 : idx === n - 2 ? 2 : 1)

  const scores = new Map<string, number>()
  let riskLevel = 0
  for (const cat of LEXICON) {
    let hits = 0
    userMessages.forEach((msg, idx) => {
      for (const w of cat.words) {
        if (msg.includes(w)) hits += weightOf(idx)
      }
    })
    if (hits > 0) {
      const score = cat.weight * (1 + Math.log2(hits))
      scores.set(cat.emotion, score)
      riskLevel = Math.max(riskLevel, cat.risk)
    }
  }

  const negativeSum = (['危机', '绝望', '悲伤', '焦虑', '疲惫', '愤怒'] as const)
    .reduce((s, k) => s + (scores.get(k) ?? 0), 0)
  const positiveSum = scores.get('开心') ?? 0

  let primaryEmotion = '平静'
  if (scores.size > 0) {
    primaryEmotion = [...scores.entries()].sort((a, b) => b[1] - a[1])[0][0]
  }
  const isNegative = negativeSum > positiveSum

  // 强度：主要情绪得分占主导，映射到 30~95
  const mainScore = Math.max(negativeSum, positiveSum)
  const emotionScore = Math.min(95, Math.round(28 + mainScore * 3.2))

  // 中度负面且强度高 → 风险升为 2
  if (riskLevel === 1 && emotionScore >= 75) riskLevel = 2

  const preset = SUGGESTIONS[primaryEmotion] ?? SUGGESTIONS.平静
  const result: EmotionAnalysis = {
    primaryEmotion,
    emotionScore,
    isNegative,
    riskLevel,
    suggestion: preset.suggestion,
    improvementSuggestions: preset.tips,
  }
  if (riskLevel >= 2) result.riskDescription = RISK_TEXT[riskLevel]
  return result
}

/** 大模型分析（OpenAI 兼容协议，非流式），失败自动回退规则引擎 */
async function analyzeByLLM(userMessages: string[]): Promise<EmotionAnalysis> {
  const prompt =
    '你是心理情绪分析助手。根据用户最近的对话内容，输出严格的 JSON（不要任何其他文字）：' +
    '{"primaryEmotion":"主情绪词(开心/平静/悲伤/焦虑/疲惫/愤怒/恐惧/绝望 之一)",' +
    '"emotionScore":0到100的情绪强度,"isNegative":是否负面(true/false),' +
    '"riskLevel":0到3的心理风险等级(0正常 1关注 2预警 3危机),' +
    '"suggestion":"一句温暖专业的建议(50字内)",' +
    '"improvementSuggestions":["2-3条具体的改善建议"]}\n\n用户对话内容：\n' +
    userMessages.map((m, i) => `${i + 1}. ${m}`).join('\n')

  const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.ai.apiKey}` },
    body: JSON.stringify({
      model: config.ai.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const json = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
  const content = json.choices?.[0]?.message?.content
  if (!content) throw new Error('空响应')
  const raw = JSON.parse(content.replace(/^```json\s*|\s*```$/g, ''))

  const emotionScore = Math.max(0, Math.min(100, Math.round(Number(raw.emotionScore) || 0)))
  const riskLevel = Math.max(0, Math.min(3, Math.round(Number(raw.riskLevel) || 0)))
  const result: EmotionAnalysis = {
    primaryEmotion: String(raw.primaryEmotion || '平静'),
    emotionScore,
    isNegative: Boolean(raw.isNegative),
    riskLevel,
    suggestion: String(raw.suggestion || '情绪状态平稳'),
    improvementSuggestions: Array.isArray(raw.improvementSuggestions) ? raw.improvementSuggestions.map(String).slice(0, 3) : [],
  }
  if (riskLevel >= 2) result.riskDescription = String(raw.riskDescription || RISK_TEXT[riskLevel])
  return result
}

/** 对一个会话的近期用户消息做情绪分析 */
export async function analyzeEmotion(userMessages: string[]): Promise<EmotionAnalysis> {
  if (userMessages.length === 0) {
    return {
      primaryEmotion: '平静',
      emotionScore: 30,
      isNegative: false,
      riskLevel: 0,
      suggestion: '我们才刚认识，多和我说说话，我才能更懂你呀',
      improvementSuggestions: [],
    }
  }
  const recent = userMessages.slice(-10)
  if (config.ai.enabled && config.ai.apiKey) {
    try {
      // 整体超时保护：大模型挂起时及时降级为规则引擎，避免调用方长时间等待
      return await Promise.race([
        analyzeByLLM(recent),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('AI 分析超时')), 30_000),
        ),
      ])
    } catch {
      // 大模型失败/超时时降级为规则引擎，保证功能可用
      return analyzeByRules(recent)
    }
  }
  return analyzeByRules(recent)
}
