/* ============================================================
   ECharts 统一主题 · 温暖疗愈风
   - 色板与 src/styles/design-tokens.scss 保持一致（唯一取色处）
   - 只注册配色 / 轴线 / 网格 / tooltip 外观，不含任何数据逻辑
   ============================================================ */
import * as echarts from 'echarts'

/* 图表色板（与设计令牌同源） */
export const CHART_COLORS = {
  primary: '#7A9E7E',
  accent: '#E8927C',
  sand: '#D9B98C',
  info: '#8A9BA8',
  plum: '#B08968',
  areaTop: 'rgba(122, 158, 126, 0.28)',
  areaBottom: 'rgba(122, 158, 126, 0.02)'
}

const THEME_NAME = 'healing'

const healingTheme = {
  color: [
    CHART_COLORS.primary,
    CHART_COLORS.accent,
    CHART_COLORS.sand,
    CHART_COLORS.info,
    CHART_COLORS.plum
  ],
  backgroundColor: 'transparent',
  textStyle: {
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif"
  },
  legend: {
    textStyle: { color: '#6B645C' }
  },
  tooltip: {
    backgroundColor: '#FFFDF9',
    borderColor: '#E5DCCE',
    borderWidth: 1,
    padding: [10, 14],
    borderRadius: 8,
    textStyle: { color: '#3E3A36' },
    extraCssText: 'box-shadow: 0 4px 16px rgba(62, 58, 54, 0.07);'
  },
  categoryAxis: {
    axisLine: { lineStyle: { color: '#EDE5D8' } },
    axisTick: { show: false },
    axisLabel: { color: '#928A80' }
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: '#928A80' },
    splitLine: { lineStyle: { color: '#F1EAE0' } }
  }
}

let registered = false

/** 幂等注册主题，图表初始化时传入该主题名 */
export function ensureHealingTheme() {
  if (!registered) {
    echarts.registerTheme(THEME_NAME, healingTheme)
    registered = true
  }
  return THEME_NAME
}
