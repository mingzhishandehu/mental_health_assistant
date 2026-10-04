<template>
    <div class="emotional-page">
        <PageHead title="情绪日志" subtitle="查看用户情绪记录与AI分析结果" />
        <TableSearch :formItem="formItem" @search="handleSearch" />
        <el-table :data="tableData" v-loading="loading" style="width: 100%" class="data-table" header-row-class-name="table-header">
            <el-table-column prop="userId" label="用户ID" width="90" />
            <el-table-column label="用户" width="160">
                <template #default="scope">
                    <div class="user-cell">
                        <el-avatar :size="32" :style="{ background: getAvatarColor(scope.row.nickname) }">{{ scope.row.nickname?.charAt(0) || 'U' }}</el-avatar>
                        <div class="user-meta">
                            <span class="nickname">{{ scope.row.nickname || '-' }}</span>
                            <span class="username">{{ scope.row.username || '-' }}</span>
                        </div>
                    </div>
                </template>
            </el-table-column>
            <el-table-column prop="diaryDate" label="记录日期" width="120" />
            <el-table-column label="情绪评分" width="180">
                <template #default="scope">
                    <div class="mood-cell">
                        <el-rate :model-value="scope.row.moodScore" :max="10" disabled />
                        <span class="mood-score">{{ scope.row.moodScore }}</span>
                    </div>
                </template>
            </el-table-column>
            <el-table-column label="主要情绪" width="110">
                <template #default="scope">
                    <span class="emotion-tag" :class="getEmotionTagType(scope.row.dominantEmotion)">
                        {{ scope.row.dominantEmotion || '未标记' }}
                    </span>
                </template>
            </el-table-column>
            <el-table-column label="生活指标" width="140">
                <template #default="scope">
                    <div class="life-indicators">
                        <div class="indicator-row">
                            <span class="indicator-label">睡眠</span>
                            <el-rate :model-value="scope.row.sleepQuality" :max="5" disabled size="small" />
                        </div>
                        <div class="indicator-row">
                            <span class="indicator-label">压力</span>
                            <el-rate :model-value="scope.row.stressLevel" :max="5" disabled size="small" />
                        </div>
                    </div>
                </template>
            </el-table-column>
            <el-table-column prop="emotionTriggers" label="情绪触发因素" min-width="160" show-overflow-tooltip />
            <el-table-column prop="diaryContent" label="日记内容" min-width="220" show-overflow-tooltip />
            <el-table-column label="操作" width="160" fixed="right">
                <template #default="scope">
                    <el-button @click="viewSessionDetail(scope.row)" text type="primary">详情</el-button>
                    <el-button @click="handleDelete(scope.row)" text type="danger">删除</el-button>
                </template>
            </el-table-column>
        </el-table>
        <el-pagination
            v-if="pagination.total > pagination.size"
            style="margin-top: 24px"
            :current-page="pagination.current"
            :page-size="pagination.size"
            layout="prev, pager, next, total"
            :total="pagination.total"
            @change="handleChange"
            class="pagination-bar"
        />

        <el-dialog v-model="detailDialogVisible" title="情绪日志详情" width="820px" :close-on-click-modal="false" class="detail-dialog">
            <div class="detail-content" v-if="currentDetail">
                <div class="detail-section">
                    <h4><el-icon><User /></el-icon> 用户信息</h4>
                    <el-descriptions :column="2" border>
                        <el-descriptions-item label="用户名">{{ currentDetail.username }}</el-descriptions-item>
                        <el-descriptions-item label="昵称">{{ currentDetail.nickname }}</el-descriptions-item>
                        <el-descriptions-item label="用户ID">{{ currentDetail.userId }}</el-descriptions-item>
                        <el-descriptions-item label="记录日期">{{ currentDetail.diaryDate }}</el-descriptions-item>
                    </el-descriptions>
                </div>
                <div class="detail-section">
                    <h4><el-icon><Star /></el-icon> 情绪状态</h4>
                    <el-descriptions :column="2" border>
                        <el-descriptions-item label="情绪评分">
                            <div class="mood-cell">
                                <el-rate :model-value="currentDetail.moodScore" :max="10" disabled />
                                <span class="mood-score">{{ currentDetail.moodScore }}</span>
                            </div>
                        </el-descriptions-item>
                        <el-descriptions-item label="主要情绪">
                            <span class="emotion-tag" :class="getEmotionTagType(currentDetail.dominantEmotion)">
                                {{ currentDetail.dominantEmotion || '-' }}
                            </span>
                        </el-descriptions-item>
                        <el-descriptions-item label="睡眠质量">{{ currentDetail.sleepQuality || '-' }}/5</el-descriptions-item>
                        <el-descriptions-item label="压力水平">{{ currentDetail.stressLevel || '-' }}/5</el-descriptions-item>
                    </el-descriptions>
                </div>
                <div class="detail-section">
                    <h4><el-icon><Document /></el-icon> 日记内容</h4>
                    <el-descriptions :column="1" border>
                        <el-descriptions-item label="情绪触发因素">{{ currentDetail.emotionTriggers || '无' }}</el-descriptions-item>
                        <el-descriptions-item label="日记内容">{{ currentDetail.diaryContent || '无' }}</el-descriptions-item>
                    </el-descriptions>
                </div>
                <div class="detail-section" v-if="aiData">
                    <h4><el-icon><MagicStick /></el-icon> AI情绪分析结果</h4>
                    <div class="ai-analysis-result">
                        <el-descriptions :column="2" border>
                            <el-descriptions-item label="主要情绪">
                                <span class="emotion-tag" :class="getAiEmotionTagType(aiData.primaryEmotion)">
                                    {{ aiData.primaryEmotion || '-' }}
                                </span>
                            </el-descriptions-item>
                            <el-descriptions-item label="情绪强度">
                                <el-progress :percentage="aiData.emotionScore || 0"
                                    :color="getEmotionScoreColor(aiData.emotionScore)" :stroke-width="8" />
                            </el-descriptions-item>
                            <el-descriptions-item label="风险等级">
                                <span class="risk-tag" :class="`risk-level-${aiData.riskLevel}`">
                                    {{ getRiskLevelText(aiData.riskLevel) }}
                                </span>
                            </el-descriptions-item>
                            <el-descriptions-item label="情绪性质">
                                <span class="emotion-tag" :class="aiData.isNegative ? 'negative' : 'positive'">
                                    {{ aiData.isNegative ? '负面情绪' : '正面情绪' }}
                                </span>
                            </el-descriptions-item>
                        </el-descriptions>
                        <div class="ai-suggestion-section" v-if="aiData.suggestion">
                            <h5>专业建议</h5>
                            <div class="suggestion-content">{{ aiData.suggestion }}</div>
                        </div>
                        <div class="ai-risk-section" v-if="aiData.riskDescription">
                            <h5>风险描述</h5>
                            <div class="risk-content">{{ aiData.riskDescription }}</div>
                        </div>
                        <div class="ai-improvements-section" v-if="aiData.improvementSuggestions?.length">
                            <h5>改善建议</h5>
                            <ul class="improvement-list">
                                <li v-for="item in aiData.improvementSuggestions" :key="item">{{ item }}</li>
                            </ul>
                        </div>
                    </div>
                </div>
                <div class="detail-section">
                    <h4><el-icon><Clock /></el-icon> 时间信息</h4>
                    <el-descriptions :column="2" border>
                        <el-descriptions-item label="创建时间">{{ currentDetail.createdAt }}</el-descriptions-item>
                        <el-descriptions-item label="更新时间">{{ currentDetail.updatedAt }}</el-descriptions-item>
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
import { ref, reactive, onMounted } from 'vue'
import PageHead from '@/components/PageHead.vue'
import TableSearch from '@/components/TableSearch.vue'
import { getEmotionalPage, deleteEmotional } from '@/api/admin'
import { ElMessageBox, ElMessage } from 'element-plus'
import { User, Star, Document, MagicStick, Clock } from '@element-plus/icons-vue'

const getEmotionTagType = (emotion) => {
    const emotionTypes = {
        '开心': 'positive',
        '快乐': 'positive',
        '平静': 'calm',
        '兴奋': 'warning',
        '愤怒': 'negative',
        '悲伤': 'calm',
        '焦虑': 'warning',
        '疲惫': 'calm',
        '惊讶': 'warning',
        '困惑': 'calm'
    }
    return emotionTypes[emotion] || 'calm'
}

const getAiEmotionTagType = (emotion) => {
    const emotionTagMap = {
        '开心': 'positive',
        '快乐': 'positive',
        '平静': 'positive',
        '满足': 'positive',
        '兴奋': 'warning',
        '愤怒': 'negative',
        '悲伤': 'calm',
        '焦虑': 'warning',
        '恐惧': 'negative',
        '沮丧': 'calm',
        '压力': 'warning',
        '疲惫': 'calm'
    }
    return emotionTagMap[emotion] || 'calm'
}

/* 情绪强度进度条配色：引用设计令牌（inline style 中使用 CSS 变量） */
const getEmotionScoreColor = (score) => {
    if (score >= 80) return 'var(--color-danger)'
    if (score >= 60) return 'var(--color-warning)'
    if (score >= 40) return 'var(--color-info)'
    return 'var(--color-success)'
}

const getRiskLevelTagType = (riskLevel) => {
    const riskTagMap = { 0: 'positive', 1: 'calm', 2: 'warning', 3: 'negative' }
    return riskTagMap[riskLevel] || 'calm'
}

const getRiskLevelText = (riskLevel) => {
    const riskTextMap = { 0: '正常', 1: '关注', 2: '预警', 3: '危机' }
    return riskTextMap[riskLevel] || '未知风险等级'
}

/* 头像底色：引用设计令牌（inline style 中使用 CSS 变量） */
const avatarColors = [
    'var(--color-primary)',
    'var(--color-accent)',
    'var(--color-sand)',
    'var(--color-accent-deep)',
    'var(--color-primary-deep)',
    'var(--color-info)'
]
const getAvatarColor = (name) => {
    const index = (name || '').length % avatarColors.length
    return avatarColors[index]
}

const formItem = [
    { comp: 'input', prop: 'userId', label: '用户ID', placeholder: '请输入用户ID' },
    {
        comp: 'select', prop: 'moodScoreRange', label: '情绪评分', placeholder: '请选择评分范围', options: [
            { label: '低分（1-3）', value: '1-3' },
            { label: '中分（4-6）', value: '4-6' },
            { label: '高分（7-10）', value: '7-10' }
        ]
    }
]

const tableData = ref([])
const loading = ref(false)
const pagination = reactive({
    current: 1,
    size: 10,
    total: 0
})

const handleChange = (page) => {
    pagination.current = page
    handleSearch()
}

const handleSearch = async (formData = {}) => {
    loading.value = true
    try {
        const params = { ...pagination, ...formData }
        const { records, total } = await getEmotionalPage(params)
        tableData.value = records || []
        pagination.total = total || 0
    } catch (error) {
        tableData.value = []
        pagination.total = 0
    } finally {
        loading.value = false
    }
}

const detailDialogVisible = ref(false)
const currentDetail = ref(null)
const aiData = ref(null)

const viewSessionDetail = (row) => {
    currentDetail.value = row
    if (row.aiEmotionAnalysis) {
        try {
            aiData.value = typeof row.aiEmotionAnalysis === 'string'
                ? JSON.parse(row.aiEmotionAnalysis)
                : row.aiEmotionAnalysis
        } catch (error) {
            aiData.value = null
        }
    } else {
        aiData.value = null
    }
    detailDialogVisible.value = true
}

const handleDelete = (row) => {
    ElMessageBox.confirm('确定删除该条记录吗？', '删除确认', {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        type: 'danger'
    }).then(() => {
        deleteEmotional(row.id).then(() => {
            ElMessage.success('删除成功')
            handleSearch()
        })
    })
}

onMounted(() => {
    handleSearch()
})
</script>

<style lang="scss" scoped>
.emotional-page {
    min-height: 100%;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font-family: var(--font-family);
    padding: var(--space-6);

    .user-cell {
        display: flex;
        align-items: center;
        gap: var(--space-3);

        .user-meta {
            display: flex;
            flex-direction: column;
            line-height: 1.3;

            .nickname {
                font-size: var(--text-md);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
            }

            .username {
                font-size: var(--text-xs);
                color: var(--color-text-muted);
            }
        }
    }

    .mood-cell {
        display: flex;
        align-items: center;
        gap: var(--space-2);

        .mood-score {
            font-size: var(--text-sm);
            font-weight: var(--font-weight-semibold);
            color: var(--color-primary-deep);
        }
    }

    .life-indicators {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);

        .indicator-row {
            display: flex;
            align-items: center;
            gap: var(--space-2);
        }

        .indicator-label {
            font-size: var(--text-xs);
            color: var(--color-text-muted);
            width: 32px;
        }
    }

    .detail-content {
        .detail-section {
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
    }

    .ai-analysis-result {
        .ai-suggestion-section,
        .ai-risk-section,
        .ai-improvements-section {
            margin-top: var(--space-4);
            padding: var(--space-4);
            background: var(--color-surface-alt);
            border-radius: var(--radius-md);
            border: 1px solid var(--color-border-light);

            h5 {
                margin: 0 0 10px 0;
                color: var(--color-text-primary);
                font-size: var(--text-sm);
                font-weight: var(--font-weight-semibold);
            }
        }

        .suggestion-content,
        .risk-content {
            line-height: 1.7;
            color: var(--color-text-secondary);
            background: var(--color-surface);
            padding: var(--space-4);
            border-radius: var(--radius-sm);
            border: 1px solid var(--color-border-light);
        }

        .improvement-list {
            margin: 0;
            padding-left: 22px;

            li {
                margin-bottom: var(--space-2);
                color: var(--color-text-secondary);
                line-height: 1.6;
            }
        }
    }
}
</style>
