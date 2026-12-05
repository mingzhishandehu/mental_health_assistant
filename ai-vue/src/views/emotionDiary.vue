<template>
    <div class="emotion-diary-page">
        <div class="header-section">
            <div class="header-content">
                <div class="header-icon">
                    <el-image :src="iconUrl" style="width: 56px; height: 56px" alt="情绪日记" />
                </div>
                <div class="header-text">
                    <h1>情绪日志</h1>
                    <p>记录当下心情，AI 陪你一起理解自己</p>
                </div>
            </div>
        </div>
        <div class="content">
            <div class="diary-card mood-card">
                <div class="card-header">
                    <div class="title">今日情绪评分</div>
                    <div class="subtitle">您今天的整体情绪状态如何？（1–10 分）连续七天每天的评分都低于 6 分时，系统会提醒管理员联系您。</div>
                </div>
                <div class="rate-wrapper">
                    <el-rate
                        v-model="diaryForm.moodScore"
                        :texts="emotionStatus"
                        show-texts
                        :max="10"
                        size="large"
                    />
                    <div class="score-hint" v-if="diaryForm.moodScore">
                        {{ emotionStatus[diaryForm.moodScore - 1] }}
                    </div>
                </div>
            </div>

            <div class="diary-card emotion-select-card">
                <div class="card-header">
                    <div class="title">主要情绪</div>
                    <div class="subtitle">选择最贴近你当前感受的情绪</div>
                </div>
                <div class="emotion-grid">
                    <div v-for="emotion in emotionOptions" :key="emotion.name" class="emotion-card" :class="{'selected': emotion.name === diaryForm.dominantEmotion}" @click="selectEmotion(emotion.name)">
                        <el-image :src="emotion.url" style="width: 48px; height: 48px" :alt="emotion.name" />
                        <div class="emotion-name">{{ emotion.name }}</div>
                    </div>
                </div>
            </div>

            <div class="diary-card detail-card">
                <div class="card-header">
                    <div class="title">详细记录</div>
                </div>
                <div class="detail-form">
                    <div class="form-group">
                        <div class="form-label">
                            <el-icon><Notification /></el-icon>
                            情绪触发因素
                        </div>
                        <el-input v-model="diaryForm.emotionTriggers" placeholder="今天什么事情影响了您的情绪？" type="textarea" :rows="3" maxlength="1000" show-word-limit />
                    </div>
                    <div class="form-group">
                        <div class="form-label">
                            <el-icon><EditPen /></el-icon>
                            今日感想
                        </div>
                        <el-input v-model="diaryForm.diaryContent" placeholder="写下您今天的想法、感受或发生的有趣事情..." type="textarea" :rows="5" maxlength="2000" show-word-limit />
                    </div>
                    <div class="life-indicators">
                        <div class="indicator-group">
                            <div class="form-label">
                                <el-icon><Moon /></el-icon>
                                睡眠质量
                            </div>
                            <el-rate v-model="diaryForm.sleepQuality" :max="5" size="large" />
                        </div>
                        <div class="indicator-group">
                            <div class="form-label">
                                <el-icon><Lightning /></el-icon>
                                压力水平
                            </div>
                            <el-rate v-model="diaryForm.stressLevel" :max="5" size="large" />
                        </div>
                    </div>
                    <div class="action-buttons">
                        <button class="btn btn-ghost" @click="resetForm">重置</button>
                        <button class="btn btn-primary" :disabled="submitting" @click="submit">
                            <el-icon v-if="!submitting"><Select /></el-icon>
                            <span>{{ submitting ? '提交中...' : '提交记录' }}</span>
                        </button>
                    </div>
                </div>
            </div>

            <div class="diary-card history-card">
                <div class="history-header">
                    <div class="card-header">
                        <div class="title">我的历史记录</div>
                        <div class="subtitle">点击卡片查看 AI 分析详情</div>
                    </div>
                    <div class="history-filter">
                        <el-date-picker
                            v-model="dateRange"
                            type="daterange"
                            value-format="YYYY-MM-DD"
                            start-placeholder="开始日期"
                            end-placeholder="结束日期"
                            @change="handleDateRangeChange"
                        />
                        <button class="btn btn-ghost" @click="resetHistoryFilter">重置</button>
                    </div>
                </div>

                <el-empty
                    v-if="!historyLoading && historyList.length === 0"
                    description="还没有历史记录，写下今天的心情吧"
                />
                <div v-else class="history-list">
                    <div v-for="item in historyList" :key="item.id" class="history-item" @click="showHistoryDetail(item)">
                        <div class="history-main">
                            <div class="history-emotion">
                                <span class="emotion-tag" :class="getEmotionTagType(item.dominantEmotion)">
                                    {{ item.dominantEmotion || '未标记' }}
                                </span>
                                <div class="mood-score">
                                    <el-rate :model-value="item.moodScore" :max="10" disabled />
                                    <span>{{ item.moodScore }}</span>
                                </div>
                            </div>
                            <p class="history-content">{{ item.diaryContent || item.emotionTriggers || '未填写文字记录' }}</p>
                        </div>
                        <div class="history-time">
                            <div>记录日期：{{ formatDate(item.diaryDate) }}</div>
                            <div>提交时间：{{ formatDateTime(item.createdAt) }}</div>
                            <el-button text type="danger" size="small" class="history-delete" @click.stop="confirmDeleteDiary(item)">
                                <el-icon><Delete /></el-icon> 删除
                            </el-button>
                        </div>
                    </div>
                </div>

                <el-pagination
                    v-if="historyPagination.total > historyPagination.size"
                    style="margin-top: 24px"
                    :current-page="historyPagination.currentPage"
                    :page-size="historyPagination.size"
                    layout="prev, pager, next, total"
                    :total="historyPagination.total"
                    @current-change="handleHistoryPageChange"
                />
            </div>
        </div>

        <el-dialog v-model="detailDialogVisible" title="情绪记录详情" width="760px" class="detail-dialog">
            <div v-if="currentHistory" class="history-detail">
                <div class="detail-block">
                    <h4><el-icon><Calendar /></el-icon> 基本信息</h4>
                    <el-descriptions :column="2" border>
                        <el-descriptions-item label="记录日期">{{ formatDate(currentHistory.diaryDate) }}</el-descriptions-item>
                        <el-descriptions-item label="提交时间">{{ formatDateTime(currentHistory.createdAt) }}</el-descriptions-item>
                        <el-descriptions-item label="情绪评分">
                            <div class="mood-score">
                                <el-rate :model-value="currentHistory.moodScore" :max="10" disabled />
                                <span>{{ currentHistory.moodScore }}</span>
                            </div>
                        </el-descriptions-item>
                        <el-descriptions-item label="主要情绪">
                            <span class="emotion-tag" :class="getEmotionTagType(currentHistory.dominantEmotion)">
                                {{ currentHistory.dominantEmotion || '-' }}
                            </span>
                        </el-descriptions-item>
                        <el-descriptions-item label="睡眠质量">{{ currentHistory.sleepQuality || '-' }}/5</el-descriptions-item>
                        <el-descriptions-item label="压力水平">{{ currentHistory.stressLevel || '-' }}/5</el-descriptions-item>
                        <el-descriptions-item label="情绪触发因素" :span="2">{{ currentHistory.emotionTriggers || '未填写' }}</el-descriptions-item>
                        <el-descriptions-item label="今日感想" :span="2">{{ currentHistory.diaryContent || '未填写' }}</el-descriptions-item>
                    </el-descriptions>
                </div>

                <div v-if="currentAnalysis" class="detail-block analysis-section">
                    <h4><el-icon><MagicStick /></el-icon> AI 情绪分析</h4>
                    <el-descriptions :column="2" border>
                        <el-descriptions-item label="主要情绪">{{ currentAnalysis.primaryEmotion || '-' }}</el-descriptions-item>
                        <el-descriptions-item label="情绪强度">{{ currentAnalysis.emotionScore ?? '-' }}</el-descriptions-item>
                        <el-descriptions-item label="风险等级">
                            <span class="risk-tag" :class="`risk-level-${currentAnalysis.riskLevel}`">
                                {{ getRiskText(currentAnalysis.riskLevel) }}
                            </span>
                        </el-descriptions-item>
                        <el-descriptions-item label="情绪性质">
                            <span class="emotion-tag" :class="currentAnalysis.isNegative ? 'negative' : 'positive'">
                                {{ currentAnalysis.isNegative ? '需要关注' : '整体平稳' }}
                            </span>
                        </el-descriptions-item>
                        <el-descriptions-item label="建议" :span="2">{{ currentAnalysis.suggestion || '暂无建议' }}</el-descriptions-item>
                    </el-descriptions>
                </div>
            </div>
            <template #footer>
                <button class="btn btn-ghost" @click="detailDialogVisible = false">关闭</button>
            </template>
        </el-dialog>
    </div>
</template>

<script setup>
import { dayjs, ElMessage, ElMessageBox } from 'element-plus'
import { ref, reactive, computed, onMounted } from 'vue'
import { addEmotionDiary, deleteMyEmotionDiary, getMyEmotionDiaryPage } from '@/api/frontend'
import { Notification, EditPen, Moon, Lightning, Select, Calendar, MagicStick, Delete } from '@element-plus/icons-vue'

const emotionStatus = ['绝望崩溃', '消沉抑郁', '焦虑烦躁', '低落不悦', '平静淡然', '轻松惬意', '愉悦舒心', '欢欣满足', '兴奋欣喜', '极致幸福']

const emotionOptions = [
    { name: '开心', url: new URL('@/assets/images/开心.png', import.meta.url).href },
    { name: '平静', url: new URL('@/assets/images/平静.png', import.meta.url).href },
    { name: '焦虑', url: new URL('@/assets/images/焦虑.png', import.meta.url).href },
    { name: '悲伤', url: new URL('@/assets/images/悲伤.png', import.meta.url).href },
    { name: '兴奋', url: new URL('@/assets/images/兴奋.png', import.meta.url).href },
    { name: '疲惫', url: new URL('@/assets/images/疲惫.png', import.meta.url).href },
    { name: '惊讶', url: new URL('@/assets/images/惊讶.png', import.meta.url).href },
    { name: '困惑', url: new URL('@/assets/images/困惑.png', import.meta.url).href },
]

const selectEmotion = (emotion) => {
    diaryForm.dominantEmotion = emotion
}

const diaryForm = reactive({
    diaryDate: dayjs().format('YYYY-MM-DD'),
    moodScore: null,
    dominantEmotion: '',
    emotionTriggers: '',
    diaryContent: '',
    sleepQuality: null,
    stressLevel: null
})

const resetForm = () => {
    Object.assign(diaryForm, {
        diaryDate: dayjs().format('YYYY-MM-DD'),
        moodScore: null,
        dominantEmotion: '',
        emotionTriggers: '',
        diaryContent: '',
        sleepQuality: null,
        stressLevel: null
    })
}

const submitting = ref(false)
const historyList = ref([])
// 历史记录的加载状态。
// 模板里要靠它区分"还没加载完"和"真的没有记录" —— 不加的话进页面会先闪一下空状态。
const historyLoading = ref(false)
const dateRange = ref([])
const historyPagination = reactive({
    currentPage: 1,
    size: 6,
    total: 0
})
const detailDialogVisible = ref(false)
const currentHistory = ref(null)

const currentAnalysis = computed(() => {
    if (!currentHistory.value?.aiEmotionAnalysis) return null
    try {
        return typeof currentHistory.value.aiEmotionAnalysis === 'string'
            ? JSON.parse(currentHistory.value.aiEmotionAnalysis)
            : currentHistory.value.aiEmotionAnalysis
    } catch (error) {
        return null
    }
})

const formatDate = (value) => {
    return value ? dayjs(value).format('YYYY年M月D日') : '-'
}

const formatDateTime = (value) => {
    return value ? dayjs(value).format('YYYY年M月D日 HH:mm:ss') : '-'
}

const getRiskText = (level) => {
    return { 0: '正常', 1: '关注', 2: '预警', 3: '危机' }[level] || '暂无'
}

const getEmotionTagType = (emotion) => {
    const map = {
        '开心': 'positive',
        '平静': 'calm',
        '焦虑': 'warning',
        '悲伤': 'calm',
        '兴奋': 'warning',
        '疲惫': 'calm',
        '惊讶': 'warning',
        '困惑': 'calm'
    }
    return map[emotion] || 'calm'
}

const loadHistory = async () => {
    const [startDate, endDate] = dateRange.value || []
    historyLoading.value = true
    try {
        const res = await getMyEmotionDiaryPage({
            currentPage: historyPagination.currentPage,
            size: historyPagination.size,
            startDate,
            endDate
        })
        historyList.value = res.records || []
        historyPagination.total = res.total || 0
    } catch (error) {
        historyList.value = []
        historyPagination.total = 0
    } finally {
        // 用 finally 而不是放在 try 末尾：请求失败时也要把 loading 收掉，
        // 否则会一直卡在"加载中"，空状态永远不显示。
        historyLoading.value = false
    }
}

const handleDateRangeChange = () => {
    historyPagination.currentPage = 1
    loadHistory()
}

const resetHistoryFilter = () => {
    dateRange.value = []
    historyPagination.currentPage = 1
    loadHistory()
}

const handleHistoryPageChange = (page) => {
    historyPagination.currentPage = page
    loadHistory()
}

const showHistoryDetail = (item) => {
    currentHistory.value = item
    detailDialogVisible.value = true
}

const confirmDeleteDiary = async (item) => {
    try {
        await ElMessageBox.confirm('删除后，这条情绪日记及其分析将无法恢复。确定删除吗？', '删除情绪日记', {
            type: 'warning',
            confirmButtonText: '删除',
            cancelButtonText: '取消',
        })
        await deleteMyEmotionDiary(item.id)
        historyList.value = historyList.value.filter((record) => record.id !== item.id)
        historyPagination.total = Math.max(0, historyPagination.total - 1)
        if (currentHistory.value?.id === item.id) {
            currentHistory.value = null
            detailDialogVisible.value = false
        }
        ElMessage.success('情绪日记已删除')
    } catch {
        // 取消/关闭不提示；接口失败已由请求拦截器统一报错
    }
}

const submit = async () => {
    if (!diaryForm.moodScore) {
        ElMessage.error('请先选择情绪评分')
        return
    }
    if (!diaryForm.dominantEmotion) {
        ElMessage.error('请选择主要情绪')
        return
    }
    submitting.value = true
    try {
        await addEmotionDiary(diaryForm)
        ElMessage.success('提交成功')
        resetForm()
        historyPagination.currentPage = 1
        await loadHistory()
    } catch (error) {
        // 错误已由拦截器提示
    } finally {
        submitting.value = false
    }
}

const iconUrl = new URL('@/assets/images/like.png', import.meta.url).href

onMounted(() => {
    loadHistory()
})
</script>

<style lang="scss" scoped>
.emotion-diary-page {
    min-height: 100%;
    background: var(--color-bg);
    font-family: var(--font-family);
    color: var(--color-text-primary);

    .header-section {
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border-light);
        color: var(--color-text-primary);
        padding: var(--space-12) var(--space-6);

        .header-content {
            display: flex;
            align-items: center;
            gap: var(--space-5);
            max-width: 980px;
            margin: 0 auto;

            .header-icon {
                width: 76px;
                height: 76px;
                border-radius: var(--radius-xl);
                background: var(--tint-primary);
                display: flex;
                align-items: center;
                justify-content: center;
            }

            .header-text {
                h1 {
                    font-size: var(--text-3xl);
                    font-weight: var(--font-weight-semibold);
                    letter-spacing: 1px;
                    color: var(--color-text-primary);
                    margin-bottom: var(--space-2);
                }

                p {
                    font-size: 15px;
                    color: var(--color-text-muted);
                }
            }
        }
    }

    .content {
        margin: 0 auto;
        max-width: 980px;
        padding: var(--space-10) var(--space-6);

        .diary-card {
            margin-bottom: var(--space-6);
            background: var(--color-surface);
            border-radius: var(--radius-lg);
            border: 1px solid var(--color-border-light);
            padding: var(--space-8);
            box-shadow: var(--shadow-soft);
            transition: transform var(--duration-base) var(--ease-out);

            &:hover {
                transform: translateY(-2px);
            }

            .card-header {
                margin-bottom: var(--space-6);

                .title {
                    font-size: var(--text-2xl);
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);
                    margin-bottom: var(--space-2);
                }

                .subtitle {
                    font-size: var(--text-md);
                    color: var(--color-text-muted);
                }
            }
        }

        .rate-wrapper {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: var(--space-4);
            padding: var(--space-4) 0;

            :deep(.el-rate__item) {
                font-size: 32px;
            }

            :deep(.el-rate__text) {
                font-size: var(--text-md);
                color: var(--color-primary-deep);
                font-weight: var(--font-weight-semibold);
            }

            .score-hint {
                font-size: var(--text-xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-primary-deep);
            }
        }

        .emotion-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
            gap: var(--space-4);

            .emotion-card {
                padding: var(--space-4) var(--space-3);
                border: 1px solid var(--color-border);
                border-radius: var(--radius-lg);
                text-align: center;
                cursor: pointer;
                background: var(--color-surface-alt);
                transition: transform var(--duration-base) var(--ease-out),
                            background-color var(--duration-base) var(--ease-out),
                            border-color var(--duration-base) var(--ease-out);

                &:hover {
                    transform: translateY(-2px);
                    border-color: var(--tint-primary-strong);
                    background: var(--tint-primary);
                }

                .emotion-name {
                    margin-top: 10px;
                    color: var(--color-text-secondary);
                    font-size: var(--text-sm);
                    font-weight: var(--font-weight-medium);
                }

                &.selected {
                    border-color: var(--color-primary);
                    background: var(--tint-primary);

                    .emotion-name {
                        color: var(--color-primary-deep);
                        font-weight: var(--font-weight-semibold);
                    }
                }
            }
        }

        .detail-form {
            .form-group {
                margin-bottom: var(--space-6);
            }

            .form-label {
                display: flex;
                align-items: center;
                gap: var(--space-2);
                margin: 0 0 10px;
                font-size: var(--text-md);
                font-weight: var(--font-weight-medium);
                color: var(--color-text-secondary);

                .el-icon {
                    color: var(--color-primary);
                }
            }

            .life-indicators {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
                gap: var(--space-5);
                margin: var(--space-6) 0;

                .indicator-group {
                    background: var(--color-surface-alt);
                    border-radius: var(--radius-lg);
                    padding: var(--space-5);
                    border: 1px solid var(--color-border-light);
                }
            }

            .action-buttons {
                margin-top: var(--space-7);
                display: flex;
                justify-content: flex-end;
                gap: var(--space-4);
            }
        }

        .history-card {
            .history-header {
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: var(--space-4);
                margin-bottom: var(--space-6);
                flex-wrap: wrap;

                .history-filter {
                    display: flex;
                    align-items: center;
                    gap: var(--space-3);
                    flex-wrap: wrap;
                }
            }

            .history-list {
                display: flex;
                flex-direction: column;
                gap: var(--space-3);
            }

            .history-item {
                display: flex;
                justify-content: space-between;
                gap: var(--space-4);
                padding: var(--space-4);
                border-radius: var(--radius-lg);
                cursor: pointer;
                transition: background-color var(--duration-base) var(--ease-out),
                            border-color var(--duration-base) var(--ease-out);
                border: 1px solid var(--color-border-light);
                background: var(--color-surface-alt);

                &:hover {
                    background: var(--tint-primary);
                    border-color: var(--tint-primary-strong);
                }

                .history-main {
                    flex: 1;
                    min-width: 0;

                    .history-emotion {
                        display: flex;
                        align-items: center;
                        gap: var(--space-3);
                        margin-bottom: 10px;
                        flex-wrap: wrap;

                        .mood-score {
                            display: flex;
                            align-items: center;
                            gap: var(--space-2);
                            color: var(--color-primary-deep);
                            font-weight: var(--font-weight-semibold);
                            font-size: var(--text-sm);
                        }
                    }

                    .history-content {
                        margin: 0;
                        color: var(--color-text-secondary);
                        overflow: hidden;
                        text-overflow: ellipsis;
                        white-space: nowrap;
                        font-size: var(--text-sm);
                    }
                }

                .history-time {
                    min-width: 180px;
                    font-size: var(--text-xs);
                    line-height: 1.8;
                    color: var(--color-text-muted);
                    text-align: right;

                    .history-delete {
                        margin-top: var(--space-2);
                    }
                }
            }
        }
    }

    .history-detail {
        .detail-block {
            margin-bottom: var(--space-6);

            h4 {
                margin: 0 0 var(--space-4) 0;
                color: var(--color-text-primary);
                font-size: 15px;
                font-weight: var(--font-weight-semibold);
                display: flex;
                align-items: center;
                gap: var(--space-2);

                .el-icon {
                    color: var(--color-primary);
                }
            }
        }

        .mood-score {
            display: flex;
            align-items: center;
            gap: var(--space-2);
            color: var(--color-primary-deep);
            font-weight: var(--font-weight-semibold);
        }

        .analysis-section {
            padding: var(--space-4);
            background: var(--tint-primary);
            border-radius: var(--radius-md);
            border: 1px solid var(--tint-primary-strong);
        }
    }

    :deep(.el-input__wrapper),
    :deep(.el-textarea__inner) {
        border-radius: var(--radius-md);
    }

    :deep(.el-textarea__inner) {
        padding: var(--space-4);
    }

    :deep(.el-pagination) {
        justify-content: center;
    }
}

@media (max-width: 768px) {
    .emotion-diary-page {
        .header-section {
            padding: var(--space-8) var(--space-5);

            .header-content {
                flex-direction: column;
                text-align: center;

                .header-text h1 {
                    font-size: var(--text-2xl);
                }
            }
        }

        .content {
            padding: var(--space-6) var(--space-4);

            .diary-card {
                padding: var(--space-5);
            }

            .history-card .history-header {
                flex-direction: column;
            }

            .history-card .history-item {
                flex-direction: column;
                gap: 10px;

                .history-time {
                    text-align: left;
                }
            }
        }

        .action-buttons {
            flex-direction: column;

            .btn {
                width: 100%;
            }
        }
    }
}
</style>
