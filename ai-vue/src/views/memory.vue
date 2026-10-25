<template>
    <div class="memory-page">
        <section class="memory-hero">
            <div class="hero-icon"><el-icon><Collection /></el-icon></div>
            <div>
                <h1>我的记忆</h1>
                <p>查看解愠从对话中整理出的信息，并随时删除你不想保留的内容。</p>
            </div>
            <el-button class="refresh-button" :loading="loading" @click="loadMemories">
                <!-- loading 时 Element Plus 会自带头部旋转图标，自己的图标要让位，否则按钮会突然变宽 -->
                <el-icon v-if="!loading"><Refresh /></el-icon> 刷新
            </el-button>
        </section>

        <main class="memory-content">
            <el-alert class="privacy-note" type="info" :closable="false" show-icon>
                <template #title>记忆由系统自动整理，仅用于改善你的对话体验。</template>
                <template #default>你可以删除任意一条记忆。删除后它不会再被用于后续对话；如需彻底删除相关内容，也请在会话和情绪日记页面分别操作。</template>
            </el-alert>

            <div class="memory-toolbar">
                <div class="toolbar-title">已保存 {{ memories.length }} 条</div>
                <el-radio-group v-model="filter" size="default">
                    <el-radio-button label="all">全部</el-radio-button>
                    <el-radio-button label="active">使用中</el-radio-button>
                    <el-radio-button label="archived">已归档</el-radio-button>
                </el-radio-group>
            </div>

            <div v-loading="loading" class="memory-list">
                <el-empty v-if="!loading && filteredMemories.length === 0" description="暂时没有保存的记忆" />
                <article v-for="memory in filteredMemories" :key="memory.id" class="memory-card">
                    <div class="memory-card-main">
                        <div class="memory-card-meta">
                            <el-tag size="small" effect="plain">{{ categoryLabel(memory.category) }}</el-tag>
                            <el-tag v-if="memory.track === 'episodic'" size="small" type="success" effect="plain">经历</el-tag>
                            <el-tag v-else size="small" type="warning" effect="plain">长期特征</el-tag>
                            <span v-if="memory.archivedAt" class="archived-label">已归档</span>
                            <span v-else-if="memory.supersededBy" class="archived-label">已过时</span>
                        </div>
                        <p class="memory-text">{{ memory.content }}</p>
                        <div class="memory-card-footer">
                            <span v-if="memory.occurredHint || memory.occurredAt">
                                发生时间：{{ memory.occurredHint || formatDate(memory.occurredAt) }}
                            </span>
                            <span>记录于 {{ formatDate(memory.createdAt) }}</span>
                        </div>
                    </div>
                    <el-button class="delete-button" text type="danger" @click="confirmDelete(memory)">
                        <el-icon><Delete /></el-icon>
                        删除
                    </el-button>
                </article>
            </div>

            <section class="access-log-section">
                <div class="access-log-heading">
                    <div>
                        <h2>管理员访问记录</h2>
                        <p>仅记录访问时间、用途和数据类型，不展示你的对话或日记内容。</p>
                    </div>
                    <el-button text type="primary" :loading="logsLoading" @click="toggleAccessLogs">
                        {{ logsVisible ? '收起记录' : '查看记录' }}
                    </el-button>
                </div>
                <div v-if="logsVisible" class="access-log-scroll" tabindex="0" role="region" aria-label="管理员访问记录">
                <el-table v-loading="logsLoading" :data="accessLogs" class="access-log-table" empty-text="暂无访问记录">
                    <el-table-column prop="viewedAt" label="时间" min-width="170" />
                    <el-table-column label="数据类型" min-width="130" :formatter="formatResourceType" />
                    <el-table-column label="用途" min-width="180" :formatter="formatAction" />
                </el-table>
                </div>
            </section>
        </main>
    </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Collection, Delete, Refresh } from '@element-plus/icons-vue'
import { deleteMyMemory, getMyAccessLogs, getMyMemories } from '@/api/frontend'

const CATEGORY_LABELS = {
    fact: '身份背景',
    relationship: '重要的人',
    goal: '目标与计划',
    concern: '反复出现的困扰',
    preference: '稳定偏好',
}

const loading = ref(false)
const memories = ref([])
const filter = ref('all')
const logsLoading = ref(false)
const logsVisible = ref(false)
const accessLogs = ref([])

/** 兼容服务端返回数组、{ memories } 或双轨 { active, archived }。 */
const normalizeMemories = (payload) => {
    const data = payload?.data ?? payload
    if (Array.isArray(data)) return data
    if (Array.isArray(data?.memories)) return data.memories
    const active = Array.isArray(data?.active) ? data.active : []
    const archived = Array.isArray(data?.archived) ? data.archived : []
    return [...active, ...archived]
}

// 被取代的记忆（supersededBy 非空）已不再注入对话，和归档的一样不算"使用中"
const filteredMemories = computed(() => memories.value.filter((memory) => {
    if (filter.value === 'active') return !memory.archivedAt && !memory.supersededBy
    if (filter.value === 'archived') return !!memory.archivedAt || !!memory.supersededBy
    return true
}))

const categoryLabel = (category) => CATEGORY_LABELS[category] || '其他'

// 审计字段是英文枚举，展示前翻译一下；未知值原样兜底
const RESOURCE_TYPE_LABELS = { session: '咨询会话', crisis_contact: '危机联系方式' }
const ACTION_LABELS = { read: '查看' }
const formatResourceType = (row) => RESOURCE_TYPE_LABELS[row.resourceType] || row.resourceType
const formatAction = (row) => ACTION_LABELS[row.action] || row.action

const formatDate = (value) => {
    if (!value) return ''
    const parsed = new Date(String(value).includes(' ') ? String(value).replace(' ', 'T') : value)
    if (Number.isNaN(parsed.getTime())) return String(value)
    return parsed.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

const loadMemories = async () => {
    loading.value = true
    try {
        memories.value = normalizeMemories(await getMyMemories())
    } catch {
        // 请求拦截器已提示错误，页面保留上一次已加载的数据。
    } finally {
        loading.value = false
    }
}

const confirmDelete = async (memory) => {
    try {
        await ElMessageBox.confirm(
            '删除后，这条信息不会再用于后续对话。确定删除吗？',
            '删除记忆',
            { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
        )
        await deleteMyMemory(memory.id)
        memories.value = memories.value.filter((item) => item.id !== memory.id)
        ElMessage.success('记忆已删除')
    } catch {
        // 取消/关闭不提示；接口失败已由请求拦截器统一报错
    }
}

const toggleAccessLogs = async () => {
    if (logsVisible.value) {
        logsVisible.value = false
        return
    }
    logsLoading.value = true
    try {
        const payload = await getMyAccessLogs()
        const data = payload?.data ?? payload
        accessLogs.value = Array.isArray(data) ? data : (data?.records || data?.logs || [])
        logsVisible.value = true
    } catch {
        // 请求拦截器已提示错误。
    } finally {
        logsLoading.value = false
    }
}

onMounted(loadMemories)
</script>

<style scoped lang="scss">
.memory-page {
    min-height: 100%;
    padding: var(--space-8) var(--space-6) var(--space-12);
    background: var(--color-bg);
}

.memory-hero,
.memory-content {
    max-width: 1040px;
    margin: 0 auto;
}

.memory-hero {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    margin-bottom: var(--space-6);

    .hero-icon {
        display: grid;
        place-items: center;
        width: 58px;
        height: 58px;
        border-radius: var(--radius-lg);
        color: var(--color-primary-deep);
        background: var(--tint-primary);
        font-size: 28px;
    }

    h1 { margin: 0 0 var(--space-1); font-size: var(--text-3xl); color: var(--color-text-primary); }
    p { margin: 0; color: var(--color-text-secondary); font-size: var(--text-md); }
    .refresh-button { margin-left: auto; }
}

.privacy-note { margin-bottom: var(--space-6); }

.memory-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    margin-bottom: var(--space-4);

    .toolbar-title { color: var(--color-text-secondary); font-size: var(--text-md); }
}

.memory-list { min-height: 180px; }

.access-log-section {
    margin-top: var(--space-8);
    padding: var(--space-5) var(--space-6);
    border: 1px solid var(--color-border-light);
    border-radius: var(--radius-lg);
    background: var(--color-surface);

    .access-log-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-4);
    }

    h2 { margin: 0 0 var(--space-1); font-size: var(--text-lg); color: var(--color-text-primary); }
    p { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); }
    .access-log-scroll { max-width: 100%; overflow-x: auto; }
    .access-log-table { margin-top: var(--space-4); }
}

.memory-card {
    display: flex;
    align-items: flex-start;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-6);
    margin-bottom: var(--space-3);
    border: 1px solid var(--color-border-light);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
    box-shadow: var(--shadow-soft);
    transition: box-shadow var(--duration-fast) var(--ease-out);

    &:hover { box-shadow: var(--shadow-sm); }
    .memory-card-main { min-width: 0; flex: 1; }
    .memory-card-meta { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); }
    .archived-label { color: var(--color-text-muted); font-size: var(--text-sm); }
    .memory-text { margin: var(--space-3) 0; color: var(--color-text-primary); font-size: var(--text-lg); line-height: 1.65; word-break: break-word; }
    .memory-card-footer { display: flex; flex-wrap: wrap; gap: var(--space-4); color: var(--color-text-muted); font-size: var(--text-sm); }
    .delete-button { flex-shrink: 0; margin-top: var(--space-1); }
}

@media (max-width: 640px) {
    .memory-page { padding: var(--space-6) var(--space-4) var(--space-10); }
    .memory-hero { align-items: flex-start; flex-wrap: wrap; }
    .memory-hero .refresh-button { margin-left: 0; }
    .memory-toolbar { align-items: flex-start; flex-direction: column; }
    .memory-card { padding: var(--space-4); }
    .memory-card .memory-text { font-size: var(--text-md); }
    .access-log-section { padding: var(--space-4); }
    .access-log-section .access-log-heading { align-items: flex-start; flex-direction: column; }
}
</style>
