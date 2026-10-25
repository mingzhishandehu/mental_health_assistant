<template>
    <div class="consultations-page">
        <PageHead title="咨询记录" subtitle="查看用户与AI助手的历史咨询会话" />
        <el-table :data="tableData" v-loading="loading" style="width: 100%" class="data-table" header-row-class-name="table-header">
            <el-table-column prop="id" label="会话ID" width="90" />
            <el-table-column label="用户" width="160">
                <template #default="scope">
                    <div class="user-cell">
                        <el-avatar :size="32" :style="{ background: getAvatarColor(scope.row.userNickname) }">{{ scope.row.userNickname?.charAt(0) || 'U' }}</el-avatar>
                        <div class="user-meta">
                            <span class="nickname">{{ scope.row.userNickname || '-' }}</span>
                            <span class="user-id">ID: {{ scope.row.userId || '-' }}</span>
                        </div>
                    </div>
                </template>
            </el-table-column>
            <el-table-column label="会话信息" min-width="260">
                <template #default="scope">
                    <div class="session-title">{{ scope.row.sessionTitle }}</div>
                    <div class="session-preview">{{ scope.row.lastMessageContent || '暂无消息' }}</div>
                </template>
            </el-table-column>
            <el-table-column prop="messageCount" label="消息数" width="100" align="center" />
            <el-table-column prop="lastMessageTime" label="最后消息时间" width="160" />
            <el-table-column label="操作" width="120" fixed="right">
                <template #default="scope">
                    <el-button type="primary" text @click="viewSessionDetail(scope.row)">详情</el-button>
                </template>
            </el-table-column>
        </el-table>
        <el-pagination
            v-if="pagination.total > pagination.size"
            style="margin-top: 24px"
            :current-page="pagination.currentPage"
            :page-size="pagination.size"
            layout="prev, pager, next, total"
            :total="pagination.total"
            @change="handleChange"
            class="pagination-bar"
        />
        <el-dialog
            v-model="showDetailDialog"
            title="咨询会话详情"
            width="70%"
            :close-on-click-modal="false"
            class="session-dialog"
        >
            <div class="session-detail">
                <div class="detail-header">
                    <div class="detail-row">
                        <div class="detail-label">用户：</div>
                        <div class="detail-value">{{ sessionDetail.userNickname }}</div>
                    </div>
                    <div class="detail-row">
                        <div class="detail-label">开始时间：</div>
                        <div class="detail-value">{{ sessionDetail.startedAt }}</div>
                    </div>
                    <div class="detail-row">
                        <div class="detail-label">消息数：</div>
                        <div class="detail-value">{{ sessionDetail.messageCount }}</div>
                    </div>
                </div>
                <div class="messages-container">
                    <div class="messages-header">
                        <h4><el-icon><ChatDotRound /></el-icon> 对话记录</h4>
                    </div>
                    <div class="messages-list" v-loading="loadingMessages">
                        <el-empty v-if="!loadingMessages && sessionMessages.length === 0" description="暂无对话记录" />
                        <div v-else v-for="message in sessionMessages" :key="message.id" class="message-item" :class="message.senderType === 1 ? 'user-message' : 'ai-message'">
                            <div class="message-header">
                                <span class="sender">
                                    <el-icon><component :is="message.senderType === 1 ? 'UserFilled' : 'ChatRound'" /></el-icon>
                                    {{ message.senderType === 1 ? '用户' : 'AI助手' }}
                                </span>
                                <span class="time">{{ message.createdAt }}</span>
                            </div>
                            <div class="message-content">{{ message.content }}</div>
                        </div>
                    </div>
                </div>
            </div>
            <template #footer>
                <button class="btn btn-ghost" @click="showDetailDialog = false">关闭</button>
            </template>
        </el-dialog>
    </div>
</template>

<script setup>
import { onMounted, ref, reactive } from 'vue'
import PageHead from '@/components/PageHead.vue'
import { getConsultationPage, getSessionDetail } from '@/api/admin'
import { ChatDotRound } from '@element-plus/icons-vue'

const tableData = ref([])
const loading = ref(false)

const pagination = reactive({
    currentPage: 1,
    size: 10,
    total: 0
})

const sessionDetail = ref({})
const sessionMessages = ref([])
const loadingMessages = ref(false)
const showDetailDialog = ref(false)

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

const viewSessionDetail = (row) => {
    loadingMessages.value = true
    showDetailDialog.value = true
    sessionDetail.value = row
    getSessionDetail(row.id).then(res => {
        sessionMessages.value = res || []
    }).catch(() => { /* 拦截器已提示 */ }).finally(() => {
        loadingMessages.value = false
    })
}

const handleChange = (page) => {
    pagination.currentPage = page
    handleSearch()
}

const handleSearch = () => {
    loading.value = true
    getConsultationPage(pagination).then(res => {
        const { records, total } = res
        tableData.value = records || []
        pagination.total = total || 0
    }).catch(() => { /* 拦截器已提示 */ }).finally(() => {
        loading.value = false
    })
}

onMounted(() => {
    handleSearch()
})
</script>

<style lang="scss" scoped>
.consultations-page {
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

            .user-id {
                font-size: var(--text-xs);
                color: var(--color-text-muted);
            }
        }
    }

    .session-title {
        font-weight: var(--font-weight-medium);
        color: var(--color-text-primary);
        margin-bottom: var(--space-1);
    }

    .session-preview {
        font-size: var(--text-sm);
        color: var(--color-text-muted);
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        line-height: 1.5;
    }

    .session-detail {
        max-height: 70vh;
        overflow-y: auto;

        .detail-header {
            margin-bottom: var(--space-6);
            padding: var(--space-5);
            background: var(--color-surface-alt);
            border-radius: var(--radius-md);
            border: 1px solid var(--color-border-light);
        }

        .detail-row {
            display: flex;
            align-items: center;
            margin-bottom: 10px;

            &:last-child {
                margin-bottom: 0;
            }

            .detail-label {
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-muted);
                min-width: 80px;
                margin-right: var(--space-3);
            }

            .detail-value {
                color: var(--color-text-primary);
            }
        }
    }

    .messages-container {
        margin-top: var(--space-6);

        .messages-header {
            margin-bottom: var(--space-4);

            h4 {
                margin: 0;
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

        .messages-list {
            max-height: 420px;
            overflow-y: auto;
            border: 1px solid var(--color-border-light);
            border-radius: var(--radius-md);
            padding: var(--space-5);
            background: var(--color-surface-alt);

            .message-item {
                margin-bottom: var(--space-4);
                padding: var(--space-4);
                border-radius: var(--radius-md);
                background: var(--color-surface);
                border: 1px solid var(--color-border-light);

                &:last-child {
                    margin-bottom: 0;
                }

                &.user-message {
                    background: var(--tint-primary);
                    border-color: var(--tint-primary-strong);
                }

                &.ai-message {
                    background: var(--tint-sand);
                    border-color: var(--tint-sand);
                }
            }

            .message-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: var(--space-2);

                .sender {
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);
                    display: flex;
                    align-items: center;
                    gap: var(--space-2);

                    .el-icon {
                        color: var(--color-primary);
                    }
                }

                .time {
                    font-size: var(--text-xs);
                    color: var(--color-text-muted);
                }
            }

            .message-content {
                color: var(--color-text-primary);
                line-height: 1.7;
                white-space: pre-wrap;
                font-size: var(--text-md);
            }
        }
    }
}
</style>
