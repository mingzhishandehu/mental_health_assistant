<template>
  <div class="dashboard-page">
    <PageHead title="数据分析" subtitle="实时洞察平台用户情绪与咨询趋势" />

    <el-alert
      v-if="loadError"
      :title="loadError"
      type="error"
      show-icon
      :closable="false"
      style="margin-bottom: 20px"
    >
      <template #default>
        <el-button type="primary" size="small" @click="loadDashboard">重新加载</el-button>
      </template>
    </el-alert>

    <el-row :gutter="20">
      <el-col :xs="24" :sm="12" :lg="6" v-for="stat in statCards" :key="stat.key">
        <el-card shadow="hover" class="stat-card">
          <div class="card-content">
            <div class="avatar" :class="stat.key">
              <el-image style="width: 40px; height: 40px" :src="stat.icon" />
            </div>
            <div class="info">
              <p class="title">{{ stat.title }}</p>
              <p class="number">{{ stat.value }}</p>
              <p class="subtitle-title">{{ stat.subtitle }}</p>
            </div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <el-row class="row-gap" :gutter="20">
      <el-col :xs="24" :lg="12">
        <el-card style="width: 100%" shadow="hover" class="chart-card">
          <template #header>
            <div class="card-header">
              <span><el-icon><TrendCharts /></el-icon> 情绪趋势分析</span>
            </div>
          </template>
          <div class="chart-content">
            <div ref="emotionChartRef" style="width: 100%; height:300px"></div>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="24" :lg="12">
        <el-card style="width: 100%" shadow="hover" class="chart-card">
          <template #header>
            <div class="card-header">
              <span><el-icon><ChatDotRound /></el-icon> 咨询会话统计</span>
            </div>
          </template>
          <div class="chart-content">
            <div v-if="aiData.consultationStats" class="consultation-stats">
              <div class="stat-item">
                <div class="stat-label">总会话数</div>
                <div class="stat-value">{{ aiData.consultationStats.totalSessions }}</div>
              </div>
              <div class="stat-item">
                <div class="stat-label">平均时长</div>
                <div class="stat-value">{{ aiData.consultationStats.avgDurationMinutes }}</div>
              </div>
              <div class="stat-item">
                <div class="stat-label">活跃用户</div>
                <div class="stat-value">{{ aiData.systemOverview?.activeUsers }}</div>
              </div>
            </div>
            <div ref="consultationChartRef" style="width: 100%; height:260px"></div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <el-row class="row-gap">
      <el-col :span="24">
        <el-card style="width: 100%" shadow="hover" class="chart-card">
          <template #header>
            <div class="card-header">
              <span><el-icon><DataLine /></el-icon> 用户活跃度趋势</span>
            </div>
          </template>
          <div class="chart-content">
            <div ref="userActivityChartRef" style="width: 100%; height:300px"></div>
          </div>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { getAnalyticsOverview } from '@/api/admin'
import { onMounted, ref, computed, onBeforeUnmount } from 'vue'
import * as echarts from 'echarts'
import PageHead from '@/components/PageHead.vue'
import { TrendCharts, ChatDotRound, DataLine } from '@element-plus/icons-vue'
import { ensureHealingTheme, CHART_COLORS } from '@/utils/chartTheme'

const iconUrl1 = new URL('@/assets/images/users.png', import.meta.url).href
const iconUrl2 = new URL('@/assets/images/like.png', import.meta.url).href
const iconUrl3 = new URL('@/assets/images/comments.png', import.meta.url).href
const iconUrl4 = new URL('@/assets/images/smile.png', import.meta.url).href

const aiData = ref({
  systemOverview: null,
  consultationStats: null,
  emotionTrend: [],
  userActivity: []
})
const loadError = ref('')

let emotionChart = null
let consultationChart = null
let userActivityChart = null

const emotionChartRef = ref(null)
const consultationChartRef = ref(null)
const userActivityChartRef = ref(null)

const statCards = computed(() => {
  const ov = aiData.value.systemOverview || {}
  return [
    { key: 'users', title: '总用户数', value: ov.totalUsers ?? '-', subtitle: `活跃用户：${ov.activeUsers ?? 0}`, icon: iconUrl1 },
    { key: 'diary', title: '情绪日志', value: ov.totalDiaries ?? '-', subtitle: `今日新增：${ov.todayNewDiaries ?? 0}`, icon: iconUrl2 },
    { key: 'session', title: '咨询会话', value: ov.totalSessions ?? '-', subtitle: `今日新增：${ov.todayNewSessions ?? 0}`, icon: iconUrl3 },
    { key: 'mood', title: '平均情绪', value: ov.avgMoodScore ? `${ov.avgMoodScore}/10` : '-', subtitle: '情绪健康指数', icon: iconUrl4 }
  ]
})

const initCharts = () => {
  initEmotionChart()
  initConsultationChart()
  initUserActivityChart()
}

const initEmotionChart = () => {
  if (!emotionChartRef.value) return
  if (emotionChart) emotionChart.dispose()

  emotionChart = echarts.init(emotionChartRef.value, ensureHealingTheme())
  /* 后端按日期倒序返回，图表 x 轴需要从左往右由旧到新 */
  const TrendData = [...(aiData.value.emotionTrend || [])].sort((a, b) =>
    String(a.date).localeCompare(String(b.date))
  )

  const option = {
    legend: {
      data: ['平均情绪评分', '记录数量'],
      top: 0,
      right: 0
    },
    grid: {
      left: '2%',
      right: '4%',
      top: 40,
      bottom: '3%',
      containLabel: true
    },
    xAxis: {
      type: 'category',
      data: TrendData.map(item => item.date)
    },
    yAxis: [
      {
        type: 'value',
        position: 'left',
        min: 0,
        max: 10
      },
      {
        type: 'value',
        position: 'right'
      }
    ],
    series: [
      {
        name: '平均情绪评分',
        type: 'line',
        data: TrendData.map(item => item.avgMoodScore),
        smooth: true,
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: 3 },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: CHART_COLORS.areaTop },
              { offset: 1, color: CHART_COLORS.areaBottom }
            ]
          }
        }
      },
      {
        name: '记录数量',
        type: 'bar',
        yAxisIndex: 1,
        data: TrendData.map(item => item.recordCount),
        barWidth: '30%',
        itemStyle: { borderRadius: [6, 6, 0, 0] }
      }
    ]
  }

  emotionChart.setOption(option)
}

const initConsultationChart = () => {
  if (!consultationChartRef.value) return
  if (consultationChart) consultationChart.dispose()

  consultationChart = echarts.init(consultationChartRef.value, ensureHealingTheme())
  const dailyTrend = [...(aiData.value.consultationStats?.dailyTrend || [])].sort((a, b) =>
    String(a.date).localeCompare(String(b.date))
  )

  const option = {
    legend: {
      data: ['会话数量', '参与用户数'],
      top: 0,
      right: 0
    },
    grid: {
      left: '2%',
      right: '4%',
      bottom: '3%',
      top: 40,
      containLabel: true
    },
    xAxis: {
      type: 'category',
      data: dailyTrend.map(item => item.date)
    },
    yAxis: {
      type: 'value'
    },
    series: [
      {
        name: '会话数量',
        type: 'bar',
        data: dailyTrend.map(item => item.sessionCount),
        barWidth: '32%',
        itemStyle: { borderRadius: [6, 6, 0, 0] }
      },
      {
        name: '参与用户数',
        type: 'bar',
        data: dailyTrend.map(item => item.userCount),
        barWidth: '32%',
        itemStyle: { borderRadius: [6, 6, 0, 0] }
      }
    ]
  }

  consultationChart.setOption(option)
}

const initUserActivityChart = () => {
  if (!userActivityChartRef.value) return
  if (userActivityChart) userActivityChart.dispose()

  userActivityChart = echarts.init(userActivityChartRef.value, ensureHealingTheme())
  const activityData = [...(aiData.value.userActivity || [])].sort((a, b) =>
    String(a.date).localeCompare(String(b.date))
  )

  const option = {
    legend: {
      data: ['活跃用户', '新增用户', '日记用户', '咨询用户'],
      top: 0,
      right: 0
    },
    grid: {
      left: '2%',
      right: '4%',
      bottom: '3%',
      top: 40,
      containLabel: true
    },
    xAxis: {
      type: 'category',
      data: activityData.map(item => item.date)
    },
    yAxis: {
      type: 'value'
    },
    series: [
      {
        name: '活跃用户',
        type: 'line',
        data: activityData.map(item => item.activeUsers),
        smooth: true,
        lineStyle: { width: 3 },
        symbol: 'circle',
        symbolSize: 6,
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: CHART_COLORS.areaTop },
              { offset: 1, color: CHART_COLORS.areaBottom }
            ]
          }
        }
      },
      {
        name: '新增用户',
        type: 'line',
        data: activityData.map(item => item.newUsers),
        smooth: true,
        lineStyle: { width: 3 },
        symbol: 'circle',
        symbolSize: 6
      },
      {
        name: '日记用户',
        type: 'line',
        data: activityData.map(item => item.diaryUsers),
        smooth: true,
        lineStyle: { width: 3 },
        symbol: 'circle',
        symbolSize: 6
      },
      {
        name: '咨询用户',
        type: 'line',
        data: activityData.map(item => item.consultationUsers),
        smooth: true,
        lineStyle: { width: 3 },
        symbol: 'circle',
        symbolSize: 6
      }
    ]
  }

  userActivityChart.setOption(option)
}

const loadDashboard = async () => {
  loadError.value = ''
  try {
    const res = await getAnalyticsOverview()
    aiData.value = {
      systemOverview: null,
      consultationStats: null,
      emotionTrend: [],
      userActivity: [],
      ...res
    }
    initCharts()
  } catch (error) {
    if (!error.response) {
      loadError.value = '后端服务未启动或不可达，请确认后端正在 http://localhost:1236 运行。'
    } else if (error.response.status === 403) {
      loadError.value = '当前账号没有查看数据分析的权限。'
    } else {
      loadError.value = '数据加载失败，请稍后重试。'
    }
  }
}

const handleResize = () => {
  emotionChart?.resize()
  consultationChart?.resize()
  userActivityChart?.resize()
}

onMounted(() => {
  loadDashboard()
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  emotionChart?.dispose()
  consultationChart?.dispose()
  userActivityChart?.dispose()
  emotionChart = null
  consultationChart = null
  userActivityChart = null
})
</script>

<style lang="scss" scoped>
.dashboard-page {
    padding: var(--space-6);
    background: var(--color-bg);
    min-height: 100%;
    font-family: var(--font-family);
    color: var(--color-text-primary);

    .row-gap {
        margin-top: var(--space-5);
    }

    .stat-card {
        margin-bottom: var(--space-5);

        :deep(.el-card__body) {
            padding: var(--space-5);
        }
    }

    .card-content {
        display: flex;
        align-items: center;

        .avatar {
            margin-right: var(--space-4);
            width: 56px;
            height: 56px;
            border-radius: var(--radius-md);
            display: flex;
            align-items: center;
            justify-content: center;

            &.users {
                background: var(--tint-primary);
            }

            &.diary {
                background: var(--tint-sand);
            }

            &.session {
                background: var(--tint-info);
            }

            &.mood {
                background: var(--tint-accent);
            }
        }

        .info {
            .title {
                font-size: var(--text-sm);
                color: var(--color-text-muted);
                margin-bottom: var(--space-2);
            }

            .number,
            .value {
                font-size: var(--text-3xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                margin-bottom: var(--space-1);
                line-height: 1.2;
            }

            .subtitle-title {
                font-size: var(--text-xs);
                color: var(--color-text-muted);
            }
        }
    }

    .chart-card {
        margin-bottom: var(--space-5);

        :deep(.el-card__header) {
            border-bottom: 1px solid var(--color-border-light);
            padding: var(--space-4) var(--space-5);
        }

        .card-header {
            font-weight: var(--font-weight-semibold);
            color: var(--color-text-primary);
            display: flex;
            align-items: center;
            gap: var(--space-2);
            font-size: 15px;

            .el-icon {
                color: var(--color-primary);
            }
        }
    }

    .chart-content {
        padding: var(--space-2);
        height: 300px;
        position: relative;

        canvas {
            width: 100% !important;
            height: 100% !important;
        }

        .consultation-stats {
            display: flex;
            justify-content: space-around;
            margin-bottom: var(--space-4);

            .stat-item {
                text-align: center;

                .stat-label {
                    font-size: var(--text-xs);
                    color: var(--color-text-muted);
                    margin-bottom: var(--space-1);
                }

                .stat-value {
                    font-size: var(--text-2xl);
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);
                }
            }
        }
    }
}
</style>
