<template>
    <div class="knowledge-page">
        <PageHead title="知识文章" subtitle="管理前台心理知识库的文章内容">
            <template #buttons>
                <button class="btn btn-primary" @click="handleEdit({})">
                    <el-icon><Plus /></el-icon>
                    新增文章
                </button>
            </template>
        </PageHead>
        <TableSearch :formItem="formItem" @search="handleSearch" />
        <el-table :data="tableData" v-loading="loading" style="width: 100%; margin-top: 24px" class="data-table" header-row-class-name="table-header">
            <el-table-column label="文章标题" min-width="260" fixed="left" show-overflow-tooltip>
                <template #default="scope">
                    <div class="article-title-cell">
                        <el-icon class="title-icon"><Timer /></el-icon>
                        <span>{{ scope.row.title }}</span>
                    </div>
                </template>
            </el-table-column>
            <el-table-column label="分类" width="160">
                <template #default="scope">
                    <span class="category-tag">{{ categoryMap[scope.row.categoryId] || '-' }}</span>
                </template>
            </el-table-column>
            <el-table-column prop="authorName" label="作者" width="120" />
            <el-table-column prop="readCount" label="阅读量" width="100" align="center" />
            <el-table-column label="状态" width="100" align="center">
                <template #default="scope">
                    <span class="status-tag" :class="`status-${scope.row.status}`">
                        {{ getStatusText(scope.row.status) }}
                    </span>
                </template>
            </el-table-column>
            <el-table-column prop="updatedAt" label="更新时间" width="160" />
            <el-table-column label="操作" width="150" fixed="right" align="center">
                <template #default="scope">
                    <el-dropdown @command="(cmd) => handleCommand(cmd, scope.row)" trigger="click">
                        <el-button type="primary" text>
                            操作<el-icon class="el-icon--right"><ArrowDown /></el-icon>
                        </el-button>
                        <template #dropdown>
                            <el-dropdown-menu>
                                <el-dropdown-item command="edit">
                                    <el-icon><Edit /></el-icon> 编辑
                                </el-dropdown-item>
                                <el-dropdown-item command="publish" v-if="scope.row.status === 0 || scope.row.status === 2">
                                    <el-icon><Check /></el-icon> 发布
                                </el-dropdown-item>
                                <el-dropdown-item command="unpublish" v-if="scope.row.status === 1">
                                    <el-icon><Close /></el-icon> 下线
                                </el-dropdown-item>
                                <el-dropdown-item command="delete" divided>
                                    <el-icon><Delete /></el-icon> 删除
                                </el-dropdown-item>
                            </el-dropdown-menu>
                        </template>
                    </el-dropdown>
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
        <ArticleDialog v-model:modelValue="dialogVisible" :article="currentArticle" :categories="categories" @success="handleSuccess" />
    </div>
</template>

<script setup>
import { onMounted, ref, reactive } from 'vue'
import PageHead from '@/components/PageHead.vue'
import TableSearch from '@/components/TableSearch.vue'
import { categoryTree, articlePage, getArticleDetail, changeArticleStatus, deleteArticle } from '@/api/admin'
import ArticleDialog from '@/components/ArticleDialog.vue'
import { ElMessageBox, ElMessage } from 'element-plus'
import { Plus, Timer, ArrowDown, Edit, Check, Close, Delete } from '@element-plus/icons-vue'

const formItem = [
    { comp: 'input', prop: 'title', label: '文章标题', placeholder: '请输入文章标题' },
    { comp: 'select', prop: 'categoryId', label: '分类', placeholder: '请选择分类' },
    {
        comp: 'select', prop: 'status', label: '状态', placeholder: '请选择状态', options: [
            { label: '草稿', value: '0' },
            { label: '已发布', value: '1' },
            { label: '已下线', value: '2' }
        ]
    }
]

const pagination = reactive({
    currentPage: 1,
    size: 10,
    total: 0
})

const categoryMap = reactive({})
const categories = ref([])
const tableData = ref([])
const loading = ref(false)
const dialogVisible = ref(false)
const currentArticle = ref(null)

const getStatusType = (status) => {
    return { 0: 'info', 1: 'success', 2: 'warning' }[status] || 'info'
}

const getStatusText = (status) => {
    return { 0: '草稿', 1: '已发布', 2: '已下线' }[status] || '未知'
}

const handleSearch = async (formData = {}) => {
    loading.value = true
    try {
        const params = { ...pagination, ...formData }
        const { records, total } = await articlePage(params)
        tableData.value = records || []
        pagination.total = total || 0
    } catch (error) {
        tableData.value = []
        pagination.total = 0
    } finally {
        loading.value = false
    }
}

const handleChange = (page) => {
    pagination.currentPage = page
    handleSearch()
}

const handleSuccess = () => {
    dialogVisible.value = false
    currentArticle.value = null
    handleSearch()
}

const handleEdit = (row) => {
    if (!row.id) {
        currentArticle.value = null
        dialogVisible.value = true
    } else {
        getArticleDetail(row.id).then(res => {
            currentArticle.value = res
            dialogVisible.value = true
        }).catch(() => { /* 拦截器已提示 */ })
    }
}

const handlePublish = (row) => {
    ElMessageBox.confirm(`确认发布文章《${row.title}》吗？`, '确认发布', {
        confirmButtonText: '确认',
        cancelButtonText: '取消',
        type: 'info'
    }).then(() => {
        changeArticleStatus(row.id, { status: 1 }).then(() => {
            ElMessage.success('发布成功')
            handleSearch()
        })
    })
}

const handleUnpublish = (row) => {
    ElMessageBox.confirm(`确认下线文章《${row.title}》吗？`, '确认下线', {
        confirmButtonText: '确认',
        cancelButtonText: '取消',
        type: 'warning'
    }).then(() => {
        changeArticleStatus(row.id, { status: 2 }).then(() => {
            ElMessage.success('下线成功')
            handleSearch()
        })
    })
}

const handleDelete = (row) => {
    ElMessageBox.confirm(`确认删除文章《${row.title}》吗？`, '删除确认', {
        confirmButtonText: '确认删除',
        cancelButtonText: '取消',
        type: 'danger'
    }).then(() => {
        deleteArticle(row.id).then(() => {
            ElMessage.success('删除成功')
            handleSearch()
        })
    })
}

const handleCommand = (command, row) => {
    switch (command) {
        case 'edit': handleEdit(row); break
        case 'publish': handlePublish(row); break
        case 'unpublish': handleUnpublish(row); break
        case 'delete': handleDelete(row); break
    }
}

onMounted(async () => {
    try {
        const data = await categoryTree()
        categories.value = (data || []).map(item => {
            categoryMap[item.id] = item.categoryName
            return { label: item.categoryName, value: item.id }
        })
        formItem[1].options = categories.value
    } finally {
        handleSearch()
    }
})
</script>

<style lang="scss" scoped>
.knowledge-page {
    min-height: 100%;
    background: var(--color-bg);
    color: var(--color-text-primary);
    font-family: var(--font-family);
    padding: var(--space-6);

    .article-title-cell {
        display: flex;
        align-items: center;
        gap: var(--space-2);

        .title-icon {
            color: var(--color-text-muted);
        }

        span {
            font-weight: var(--font-weight-medium);
            color: var(--color-text-primary);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
    }

    .category-tag {
        display: inline-flex;
        align-items: center;
        padding: var(--space-1) var(--space-3);
        border-radius: var(--radius-xs);
        font-size: var(--text-xs);
        font-weight: var(--font-weight-semibold);
        color: var(--color-primary-deep);
        background: var(--tint-primary);
    }

    .status-tag {
        display: inline-flex;
        align-items: center;
        padding: var(--space-1) var(--space-3);
        border-radius: var(--radius-xs);
        font-size: var(--text-xs);
        font-weight: var(--font-weight-semibold);

        &.status-0 {
            color: var(--color-info-text);
            background: var(--tint-info);
        }
        &.status-1 {
            color: var(--color-success-text);
            background: var(--tint-primary);
        }
        &.status-2 {
            color: var(--color-warning-text);
            background: var(--tint-warning);
        }
    }
}
</style>
