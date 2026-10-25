<template>
    <div class="knowledge-page">
        <div class="header-section">
            <div class="header-content">
                <div class="header-icon">
                    <el-image :src="iconUrl" style="width: 56px; height: 56px" alt="知识库" />
                </div>
                <div class="header-text">
                    <h1>心理知识库</h1>
                    <p>专业、温暖的心理健康科普文章</p>
                </div>
            </div>
        </div>
        <div class="content">
            <div class="recommend-section">
                <div class="section-title">
                    <el-icon><Top /></el-icon>
                    推荐阅读
                </div>
                <div class="recommend-list" v-loading="recommendLoading">
                    <!-- 加上 !recommendLoading：数据还没回来时列表是空的，
                         不加这个判断会先闪一下"暂无推荐"，等数据到了又消失 -->
                    <el-empty v-if="!recommendLoading && recommendList.length === 0" description="暂无推荐" :image-size="60" />
                    <div v-for="item in recommendList" :key="item.id" class="recommend-item" @click="goToArticle(item.id)">
                        <div class="recommend-rank">{{ item.rank }}</div>
                        <div class="recommend-body">
                            <h4>{{ item.title }}</h4>
                            <p class="read-count">
                                <el-icon><Histogram /></el-icon>
                                阅读量 {{ item.readCount }}
                            </p>
                        </div>
                    </div>
                </div>
            </div>
            <div class="article-list" v-loading="listLoading">
                <div class="list-header">
                    <h2 class="list-title">最新文章</h2>
                    <span class="list-count" v-if="pagination.total">共 {{ pagination.total }} 篇</span>
                </div>
                <!-- 同上：加载中不要判定成"暂无"，否则会先闪一下空状态 -->
                <el-empty v-if="!listLoading && articleList.length === 0" description="暂无文章" />
                <div v-for="item in articleList" :key="item.id" class="article-item" @click="goToArticle(item.id)">
                    <el-image style="width: 220px; height: 150px" :src="getImage(item.coverImage)" fit="cover" class="cover-image" alt="文章封面" lazy />
                    <div class="info">
                        <div class="title-row">
                            <h3>{{ item.title }}</h3>
                            <span class="category-pill">{{ item.categoryName }}</span>
                        </div>
                        <p class="summary" v-if="item.summary">{{ item.summary }}</p>
                        <div class="meta-row">
                            <div class="meta-item">
                                <el-icon><Avatar /></el-icon>
                                <span>{{ item.authorName }}</span>
                            </div>
                            <div class="meta-item">
                                <el-icon><List /></el-icon>
                                <span>{{ dayjs(item.updatedAt).format('YYYY-MM-DD') }}</span>
                            </div>
                            <div class="meta-item">
                                <el-icon><View /></el-icon>
                                <span>{{ item.readCount }} 次阅读</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="pagination-wrapper" v-if="pagination.total > pagination.size">
                    <el-pagination
                        :page-size="pagination.size"
                        layout="prev, pager, next, total"
                        :total="pagination.total"
                        @change="handleChange"
                    />
                </div>
            </div>
        </div>
    </div>
</template>

<script setup>
    import { dayjs, ElMessage } from 'element-plus'
    import { ref, reactive, onMounted } from 'vue'
    import { getKnowledgeList } from '@/api/frontend'
    import { useRouter } from 'vue-router'
    import { Top, Histogram, Avatar, List, View } from '@element-plus/icons-vue'

    const router = useRouter()
    import iconUrl from '@/assets/images/book.png'

    const recommendList = ref([])
    const recommendLoading = ref(false)
    const listLoading = ref(false)

    const pagination = reactive({
        currentPage: 1,
        size: 5,
        total: 0
    })

    const articleList = ref([])

    const getPageList = () => {
        listLoading.value = true
        const params = {
            sortField: 'publishedAt',
            sortDirection: 'desc',
            ...pagination
        }
        getKnowledgeList(params).then(res => {
            articleList.value = res.records || []
            pagination.total = res.total || 0
        }).catch(() => { /* 拦截器已提示 */ }).finally(() => {
            listLoading.value = false
        })
    }

    import { fileBaseUrl } from '@/config/index.js'
    import fallbackCover from '@/assets/images/book.png'

    const getImage = (url) => {
        // 兜底图用本地资源，避免向第三方域名泄露访客信息
        return url ? fileBaseUrl + url : fallbackCover
    }

    const handleChange = (page) => {
        pagination.currentPage = page
        getPageList()
    }

    const goToArticle = (id) => {
        router.push(`/knowledge/article/${id}`)
    }

    onMounted(() => {
        recommendLoading.value = true
        getPageList()
        getKnowledgeList({
            sortField: 'readCount',
            sortDirection: 'desc',
            currentPage: 1,
            size: 5
        }).then(res => {
            recommendList.value = (res.records || []).map((item, index) => ({ ...item, rank: index + 1 }))
        }).catch(() => { /* 拦截器已提示 */ }).finally(() => {
            recommendLoading.value = false
        })
    })
</script>

<style lang="scss" scoped>
.knowledge-page {
    min-height: 100%;
    background: var(--color-bg);
    font-family: var(--font-family);
    color: var(--color-text-primary);

    .header-section {
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border-light);
        padding: var(--space-12) var(--space-6);

        .header-content {
            display: flex;
            align-items: center;
            gap: var(--space-5);
            max-width: 1200px;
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
        display: flex;
        gap: var(--space-7);
        margin: 0 auto;
        max-width: 1200px;
        padding: var(--space-10) var(--space-6);

        .recommend-section {
            width: 300px;
            flex-shrink: 0;
            align-self: flex-start;
            background: var(--color-surface);
            border-radius: var(--radius-lg);
            border: 1px solid var(--color-border-light);
            box-shadow: var(--shadow-soft);
            padding: var(--space-6);

            .section-title {
                font-size: var(--text-xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                margin-bottom: var(--space-5);
                padding-bottom: var(--space-4);
                border-bottom: 1px solid var(--color-border-light);
                display: flex;
                align-items: center;
                gap: var(--space-2);

                .el-icon { color: var(--color-accent); }
            }

            .recommend-list {
                display: flex;
                flex-direction: column;
                gap: var(--space-3);

                .recommend-item {
                    display: flex;
                    align-items: flex-start;
                    gap: var(--space-3);
                    padding: var(--space-4);
                    border-radius: var(--radius-md);
                    cursor: pointer;
                    transition: background-color var(--duration-base) var(--ease-out),
                                border-color var(--duration-base) var(--ease-out);
                    background: var(--color-surface-alt);
                    border: 1px solid transparent;

                    &:hover {
                        background: var(--tint-primary);
                        border-color: var(--tint-primary-strong);
                    }

                    .recommend-rank {
                        width: 26px;
                        height: 26px;
                        border-radius: 50%;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: var(--text-xs);
                        font-weight: var(--font-weight-semibold);
                        color: var(--color-primary-deep);
                        background: var(--tint-primary);
                        flex-shrink: 0;
                    }

                    .recommend-body {
                        flex: 1;
                        min-width: 0;

                        h4 {
                            font-size: var(--text-md);
                            font-weight: var(--font-weight-medium);
                            color: var(--color-text-primary);
                            line-height: 1.5;
                            display: -webkit-box;
                            -webkit-line-clamp: 2;
                            line-clamp: 2;
                            -webkit-box-orient: vertical;
                            overflow: hidden;
                            margin-bottom: var(--space-2);
                        }

                        .read-count {
                            margin: 0;
                            font-size: var(--text-xs);
                            color: var(--color-text-muted);
                            display: flex;
                            align-items: center;
                            gap: var(--space-1);
                        }
                    }
                }
            }
        }

        .article-list {
            flex: 1;
            min-width: 0;

            .list-header {
                display: flex;
                align-items: baseline;
                justify-content: space-between;
                margin-bottom: var(--space-5);

                .list-title {
                    font-size: var(--text-2xl);
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);
                }

                .list-count {
                    font-size: var(--text-sm);
                    color: var(--color-text-muted);
                }
            }

            .article-item {
                background: var(--color-surface);
                border-radius: var(--radius-lg);
                border: 1px solid var(--color-border-light);
                box-shadow: var(--shadow-soft);
                padding: var(--space-5);
                margin-bottom: var(--space-5);
                display: flex;
                gap: var(--space-5);
                cursor: pointer;
                transition: transform var(--duration-base) var(--ease-out);

                &:hover {
                    transform: translateY(-2px);
                }

                .cover-image {
                    border-radius: var(--radius-md);
                    overflow: hidden;
                    flex-shrink: 0;
                    // 图片是 lazy 的，加载完成前这块区域是透明的 ——
                    // 底下是什么就露什么，深色主题下就是一片黑。先铺一层浅色底兜住。
                    background: var(--color-surface-alt);
                }

                .info {
                    flex: 1;
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                    min-width: 0;

                    .title-row {
                        display: flex;
                        align-items: center;
                        gap: var(--space-3);
                        margin-bottom: 10px;

                        h3 {
                            font-size: var(--text-xl);
                            font-weight: var(--font-weight-semibold);
                            color: var(--color-text-primary);
                            overflow: hidden;
                            text-overflow: ellipsis;
                            white-space: nowrap;
                        }

                        .category-pill {
                            flex-shrink: 0;
                            padding: 3px 10px;
                            border-radius: var(--radius-xs);
                            font-size: var(--text-xs);
                            font-weight: var(--font-weight-semibold);
                            color: var(--color-primary-deep);
                            background: var(--tint-primary);
                        }
                    }

                    .summary {
                        color: var(--color-text-muted);
                        font-size: var(--text-md);
                        line-height: 1.7;
                        margin-bottom: var(--space-4);
                        display: -webkit-box;
                        -webkit-line-clamp: 2;
                        line-clamp: 2;
                        -webkit-box-orient: vertical;
                        overflow: hidden;
                    }

                    .meta-row {
                        display: flex;
                        align-items: center;
                        gap: var(--space-5);
                        flex-wrap: wrap;

                        .meta-item {
                            display: flex;
                            align-items: center;
                            color: var(--color-text-muted);
                            font-size: var(--text-xs);
                            gap: var(--space-1);
                        }
                    }
                }
            }
        }
    }

    .pagination-wrapper {
        display: flex;
        justify-content: center;
        padding: var(--space-5) 0;
    }
}

@media (max-width: 900px) {
    .knowledge-page {
        .content {
            flex-direction: column;

            .recommend-section {
                width: 100%;
            }

            .article-list .article-item {
                flex-direction: column;

                .cover-image {
                    width: 100% !important;
                    height: 180px !important;
                }
            }
        }
    }
}
</style>
