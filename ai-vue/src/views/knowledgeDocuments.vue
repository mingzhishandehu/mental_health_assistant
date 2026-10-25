<template>
    <div class="knowledge-documents-page">
        <PageHead
            title="文档知识库"
            subtitle="上传 PDF / Word，系统会自动解析、切分并编码，成为 AI 回答时可以引用的知识"
        />

        <div class="toolbar">
            <el-upload
                :show-file-list="false"
                :http-request="handleUpload"
                accept=".pdf,.docx"
                class="upload-trigger"
            >
                <el-button type="primary" :loading="uploading">
                    <el-icon v-if="!uploading"><Upload /></el-icon>
                    <span>上传文档</span>
                </el-button>
            </el-upload>
            <el-button :loading="loading" @click="load">
                <el-icon v-if="!loading"><Refresh /></el-icon>
                <span>刷新</span>
            </el-button>
            <span class="toolbar-hint">
                支持 .pdf / .docx，单个不超过 20MB；同一份文件重复上传不会重复入库
            </span>
        </div>

        <el-table
            :data="tableData"
            v-loading="loading"
            style="width: 100%"
            class="data-table"
            header-row-class-name="table-header"
        >
            <el-table-column label="文档" min-width="240">
                <template #default="scope">
                    <div class="doc-cell">
                        <el-icon class="doc-icon"><Document /></el-icon>
                        <div class="doc-meta">
                            <span class="doc-title">{{ scope.row.title }}</span>
                            <span class="doc-name">{{ scope.row.originalName }}</span>
                        </div>
                    </div>
                </template>
            </el-table-column>

            <el-table-column label="大小" width="100">
                <template #default="scope">{{ formatSize(scope.row.fileSize) }}</template>
            </el-table-column>

            <el-table-column label="状态" width="160">
                <template #default="scope">
                    <el-tag :type="statusOf(scope.row.status).type" effect="light" round>
                        {{ statusOf(scope.row.status).text }}
                    </el-tag>
                    <!-- 失败原因藏在 tooltip 里：解析失败的原因往往很长，摊在表格里没法看 -->
                    <el-tooltip
                        v-if="scope.row.errorMessage"
                        :content="scope.row.errorMessage"
                        placement="top"
                    >
                        <el-icon class="error-icon"><WarningFilled /></el-icon>
                    </el-tooltip>
                </template>
            </el-table-column>

            <el-table-column label="内容" width="150">
                <template #default="scope">
                    <template v-if="scope.row.status === 1">
                        <span class="content-stat">{{ scope.row.textLength }} 字</span>
                        <span class="content-stat-divider">/</span>
                        <span class="content-stat">{{ scope.row.chunkCount }} 片段</span>
                    </template>
                    <span v-else class="content-stat muted">—</span>
                </template>
            </el-table-column>

            <el-table-column label="上传人" width="120">
                <template #default="scope">{{ scope.row.uploadedByName || '-' }}</template>
            </el-table-column>

            <el-table-column prop="createdAt" label="上传时间" width="170" />

            <el-table-column label="操作" width="170" fixed="right">
                <template #default="scope">
                    <el-button text type="primary" @click="handleReindex(scope.row)">重新解析</el-button>
                    <el-button text type="danger" @click="handleDelete(scope.row)">删除</el-button>
                </template>
            </el-table-column>
        </el-table>

        <el-empty
            v-if="!loading && tableData.length === 0"
            description="还没有上传任何文档"
        />
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Document, Refresh, Upload, WarningFilled } from '@element-plus/icons-vue'
import PageHead from '@/components/PageHead.vue'
import {
    deleteKnowledgeDocument,
    knowledgeDocumentList,
    reindexKnowledgeDocument,
    uploadKnowledgeDocument,
} from '@/api/admin'

const tableData = ref([])
const loading = ref(false)
const uploading = ref(false)

/* 状态码要跟后端 DOCUMENT_STATUS 对齐：0 待索引 / 1 已索引 / 2 失败 */
const STATUS_MAP = {
    0: { text: '待索引', type: 'warning' },
    1: { text: '已索引', type: 'success' },
    2: { text: '失败', type: 'danger' },
}
const statusOf = (status) => STATUS_MAP[status] || { text: '未知', type: 'info' }

/** 只要还有文档在解析，就值得自动刷新 */
const hasPending = computed(() => tableData.value.some((row) => row.status === 0))

const formatSize = (bytes) => {
    if (!bytes) return '-'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const load = async () => {
    loading.value = true
    try {
        tableData.value = (await knowledgeDocumentList()) || []
    } finally {
        loading.value = false
    }
}

/* 覆盖 el-upload 的默认上传行为，走我们自己的接口（错误提示由 request 拦截器统一处理） */
const handleUpload = async (options) => {
    uploading.value = true
    try {
        const result = await uploadKnowledgeDocument(options.file)
        ElMessage.success(
            result?.duplicated ? '这份文件已经在知识库里了' : '上传成功，正在后台解析',
        )
        await load()
    } finally {
        uploading.value = false
    }
}

const handleReindex = async (row) => {
    await reindexKnowledgeDocument(row.id)
    ElMessage.success('已重新提交解析')
    await load()
}

const handleDelete = async (row) => {
    try {
        await ElMessageBox.confirm(
            `删除「${row.title}」会同时移除它在知识库里的所有片段，确定吗？`,
            '删除确认',
            { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
        )
    } catch {
        return // 用户点了取消
    }
    await deleteKnowledgeDocument(row.id)
    ElMessage.success('已删除')
    await load()
}

/**
 * 有文档在解析时每 3 秒刷新一次，解析完就自动停下。
 * 组件卸载必须清掉定时器 —— 否则离开页面后它还在跑，
 * 项目里另一个页面就因为漏了这一步，切走之后还在往界面上写数据。
 */
let pollTimer = null
onMounted(async () => {
    await load()
    pollTimer = setInterval(() => {
        if (hasPending.value) load()
    }, 3000)
})
onBeforeUnmount(() => {
    if (pollTimer) clearInterval(pollTimer)
})
</script>

<style lang="scss" scoped>
.knowledge-documents-page {
    // 后端布局把 .el-main 的 padding 置零了，内边距约定由**页面根元素自带**
    // （见 BackendLayout.vue 里的注释："页面根元素自带内边距，这里不再干预"）。
    // 原来漏了这一行，所以标题和描述直接顶到内容区边缘，看起来像没做样式。
    padding: var(--space-6);

    .toolbar {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-bottom: 20px;

        .upload-trigger {
            display: inline-flex;
        }

        .toolbar-hint {
            font-size: 13px;
            color: var(--color-text-muted, #909399);
        }
    }

    .doc-cell {
        display: flex;
        align-items: center;
        gap: 10px;

        .doc-icon {
            font-size: 20px;
            color: var(--el-color-primary);
            flex-shrink: 0;
        }

        .doc-meta {
            display: flex;
            flex-direction: column;
            min-width: 0;
        }

        .doc-title {
            font-weight: 500;
        }

        .doc-name {
            font-size: 12px;
            color: var(--color-text-muted, #909399);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
    }

    .error-icon {
        margin-left: 6px;
        color: var(--el-color-danger);
        cursor: help;
        vertical-align: middle;
    }

    .content-stat {
        font-size: 13px;

        &.muted {
            color: var(--color-text-muted, #909399);
        }
    }

    .content-stat-divider {
        margin: 0 4px;
        color: var(--color-text-muted, #909399);
    }
}
</style>
