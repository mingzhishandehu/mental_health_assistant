import type { Tool } from './types.js'

/**
 * 天气工具。数据源用 wttr.in —— 免费、不需要注册、支持中文城市名。
 *
 * 为什么这个项目里需要一个"查天气"的工具，值得说一句：
 * 心理状态和天气是相关的（连阴天、极端高温都会影响情绪和睡眠）。
 * 用户说"最近特别烦"的时候，知道外面连着下了一周雨，回应的分寸会不一样。
 */

const WEATHER_TIMEOUT_MS = 15_000
const MAX_FORECAST_DAYS = 3

interface WttrResponse {
  current_condition?: Array<{
    temp_C?: string
    FeelsLikeC?: string
    humidity?: string
    windspeedKmph?: string
    weatherDesc?: Array<{ value?: string }>
  }>
  nearest_area?: Array<{ areaName?: Array<{ value?: string }> }>
  weather?: Array<{ date?: string; mintempC?: string; maxtempC?: string }>
}

export const getWeatherTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_weather',
      description: [
        '查询某个城市当前的天气和气温，以及未来几天的高低温。',
        '当用户问及天气、气温、要不要带伞、适不适合出门或运动时使用。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          city: {
            type: 'string',
            description: '城市名，中文优先，例如「北京」「上海」「成都」',
          },
          days: {
            type: 'number',
            description: `要预报的天数，1~${MAX_FORECAST_DAYS}，默认 1（只看当前）`,
          },
        },
        required: ['city'],
      },
    },
  },

  async execute(args) {
    const city = String(args.city ?? '').trim()
    if (!city) return '没有指定要查的城市。'

    const days = Math.min(MAX_FORECAST_DAYS, Math.max(1, Number(args.days) || 1))

    try {
      // 天气描述会是英文（"Smoky haze"）：实测 lang=zh 参数对 JSON 格式不生效，
      // Accept-Language 头也无效 —— 这个数据源就是没有中文描述。
      // 不影响使用：这段文本是**给模型看的**，它会用中文转述给用户。
      // 真想要中文描述得自己维护一张 WWO 天气代码映射表，那点观感不值这个维护成本。
      const response = await fetch(
        `https://wttr.in/${encodeURIComponent(city)}?format=j1`,
        { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) },
      )
      if (!response.ok) {
        return `没查到「${city}」的天气（HTTP ${response.status}），可能是城市名写错了。`
      }

      const json = (await response.json()) as WttrResponse
      const current = json.current_condition?.[0]
      if (!current) return `「${city}」没有返回天气数据。`

      // 标题用**用户输入的城市名**，不用 wttr.in 返回的 areaName ——
      // 后者是英文（输入"北京"返回 "Beijing"，输入"上海"返回 "Pootung"），
      // 把英文回显给模型，它转述时可能跟着说英文，读起来别扭。
      const lines = [
        `【${city}】${current.weatherDesc?.[0]?.value ?? ''}`,
        `  气温 ${current.temp_C}°C（体感 ${current.FeelsLikeC}°C），` +
        `湿度 ${current.humidity}%，风速 ${current.windspeedKmph} km/h`,
      ]

      for (const day of (json.weather ?? []).slice(0, days)) {
        lines.push(`  ${day.date}：${day.mintempC}~${day.maxtempC}°C`)
      }

      return lines.join('\n')
    } catch (error) {
      // 外部服务的问题照实说，让模型知道"这次没查到"而不是"这个城市没有天气"
      return `查询天气失败：${error instanceof Error ? error.message : String(error)}`
    }
  },
}
