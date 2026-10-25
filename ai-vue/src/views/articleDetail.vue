<template>
    <div class="article-detail-page">
        <div class="header-section">
            <div class="back-bar">
                <button class="back-btn" @click="goBack" title="返回知识库">
                    <el-icon><ArrowLeft /></el-icon>
                    <span>返回知识库</span>
                </button>
            </div>
            <div class="header-content">
                <div class="header-icon">
                    <el-image :src="iconUrl" style="width: 56px; height: 56px" alt="文章详情" />
                </div>
                <div class="header-text">
                    <h1>知识文章详情</h1>
                    <p>阅读专业心理科普，关爱心理健康</p>
                </div>
            </div>
        </div>
        <div class="content">
            <div class="article-hero-card">
                <div class="sub-title">
                    <span class="category-pill">{{ articleDetail.categoryName }}</span>
                    <div class="meta-item">
                        <el-icon><List /></el-icon>
                        <span>{{ dayjs(articleDetail.updatedAt).format('YYYY-MM-DD') }}</span>
                    </div>
                </div>
                <h1 class="article-title">{{ articleDetail.title }}</h1>
                <div class="summary-content" v-if="articleDetail.summary">
                    <p>{{ articleDetail.summary }}</p>
                </div>
                <div class="article-meta">
                    <div class="meta-item">
                        <el-icon><Avatar /></el-icon>
                        <span>{{ articleDetail.authorName }}</span>
                    </div>
                    <div class="meta-item">
                        <el-icon><View /></el-icon>
                        <span>{{ articleDetail.readCount }} 次阅读</span>
                    </div>
                </div>
            </div>

            <div class="article-body-card">
                <div class="card-header">
                    <span><el-icon><Document /></el-icon> 正文内容</span>
                </div>
                <div class="content-wrapper" v-html="formatContent(articleDetail.content)"></div>
                <div class="tags-content" v-if="articleDetail.tagArray && articleDetail.tagArray.length">
                    <h4 class="tags-title"><el-icon><CollectionTag /></el-icon> 相关标签</h4>
                    <div class="tags-list">
                        <span v-for="tag in articleDetail.tagArray" :key="tag" class="tag-item">
                            {{ tag }}
                        </span>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { getKnowledgeDetail } from '@/api/frontend'
import { dayjs } from 'element-plus'
import { Avatar, List, View, Document, CollectionTag, ArrowLeft } from '@element-plus/icons-vue'
import DOMPurify from 'dompurify'

const iconUrl = new URL('@/assets/images/book.png', import.meta.url).href
const router = useRouter()

const props = defineProps({
    id: String
})

const articleDetail = ref({})

/* 返回知识库：若从知识库页面进入则回退（保留滚动位置），
   直接打开或从其他页面进入时明确跳转列表 */
const goBack = () => {
    const backPath = window.history.state?.back
    if (typeof backPath === 'string' && backPath.startsWith('/knowledge')) {
        router.back()
    } else {
        router.push('/knowledge')
    }
}

const formatContent = (content) => {
  if (!content) return ''
  // 文章内容来自富文本编辑器，渲染前必须消毒，防止存储型 XSS
  let formatted = DOMPurify.sanitize(content)
      .replace(/\n/g, '<br>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
  return formatted
}

onMounted(() => {
    getKnowledgeDetail(props.id).then(res => {
        articleDetail.value = res || {}
    }).catch(() => { /* 拦截器已提示 */ })
})
</script>

<style lang="scss" scoped>
.article-detail-page {
    min-height: 100%;
    background: var(--color-bg);
    font-family: var(--font-family);
    color: var(--color-text-primary);

    .header-section {
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border-light);
        padding: var(--space-10) var(--space-6);

        .back-bar {
            max-width: 1000px;
            margin: 0 auto var(--space-5);

            .back-btn {
                display: inline-flex;
                align-items: center;
                gap: var(--space-2);
                padding: var(--space-2) var(--space-4);
                border-radius: var(--radius-md);
                border: 1px solid var(--color-border);
                background: var(--color-surface);
                color: var(--color-text-secondary);
                font-family: inherit;
                font-size: var(--text-md);
                cursor: pointer;
                transition: color var(--duration-base) var(--ease-out),
                            border-color var(--duration-base) var(--ease-out);

                &:hover {
                    color: var(--color-primary-deep);
                    border-color: var(--tint-primary-strong);
                }
            }
        }

        .header-content {
            display: flex;
            align-items: center;
            gap: var(--space-5);
            max-width: 980px;
            margin: 0 auto;

            .header-icon {
                width: 68px;
                height: 68px;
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
        max-width: 820px;
        padding: var(--space-10) var(--space-6) var(--space-16);

        .article-hero-card,
        .article-body-card {
            margin-bottom: var(--space-6);
            background: var(--color-surface);
            border-radius: var(--radius-xl);
            border: 1px solid var(--color-border-light);
            padding: var(--space-10);
            box-shadow: var(--shadow-soft);
        }

        .article-hero-card {
            text-align: center;

            .sub-title {
                display: flex;
                align-items: center;
                justify-content: center;
                gap: var(--space-4);
                margin-bottom: var(--space-5);
                flex-wrap: wrap;

                .category-pill {
                    padding: var(--space-1) var(--space-4);
                    border-radius: var(--radius-xs);
                    font-size: var(--text-xs);
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-primary-deep);
                    background: var(--tint-primary);
                }

                .meta-item {
                    color: var(--color-text-muted);
                    font-size: var(--text-sm);
                    display: flex;
                    align-items: center;
                    gap: var(--space-1);
                }
            }

            .article-title {
                font-size: var(--text-3xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                line-height: 1.4;
                margin: var(--space-5) 0;
            }

            .summary-content {
                background: var(--color-surface-alt);
                border-left: 3px solid var(--color-primary);
                padding: var(--space-4) var(--space-6);
                border-radius: var(--radius-sm);
                color: var(--color-text-secondary);
                line-height: 1.9;
                text-align: left;
                margin: var(--space-6) 0;

                p {
                    margin: 0;
                }
            }

            .article-meta {
                display: flex;
                align-items: center;
                justify-content: center;
                gap: var(--space-7);
                flex-wrap: wrap;

                .meta-item {
                    display: flex;
                    align-items: center;
                    color: var(--color-text-muted);
                    font-size: var(--text-sm);
                    gap: var(--space-2);
                }
            }
        }

        .article-body-card {
            .card-header {
                font-size: var(--text-2xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                margin-bottom: var(--space-5);
                padding-bottom: var(--space-4);
                border-bottom: 1px solid var(--color-border-light);
                display: flex;
                align-items: center;
                gap: var(--space-2);

                .el-icon {
                    color: var(--color-primary);
                }
            }

            .content-wrapper {
                font-size: var(--text-lg);
                line-height: 2;
                color: var(--color-text-secondary);

                :deep(p) {
                    margin-bottom: var(--space-4);
                }

                :deep(h1),
                :deep(h2),
                :deep(h3),
                :deep(h4),
                :deep(h5),
                :deep(h6) {
                    margin: var(--space-8) 0 var(--space-4);
                    color: var(--color-text-primary);
                    font-weight: var(--font-weight-semibold);
                }

                :deep(h2) {
                    font-size: var(--text-2xl);
                    border-bottom: 1px solid var(--color-border-light);
                    padding-bottom: 10px;
                }

                :deep(h3) {
                    font-size: var(--text-xl);
                    color: var(--color-primary-deep);
                }

                :deep(ul),
                :deep(ol) {
                    padding-left: 28px;
                    margin-bottom: var(--space-4);
                }

                :deep(li) {
                    margin-bottom: 10px;
                    line-height: 1.8;
                }

                :deep(img) {
                    max-width: 100%;
                    border-radius: var(--radius-md);
                    box-shadow: var(--shadow-soft);
                }

                :deep(a) {
                    color: var(--color-primary-deep);
                    text-decoration: underline;
                    text-underline-offset: 3px;
                }

                :deep(strong) {
                    color: var(--color-text-primary);
                    font-weight: var(--font-weight-semibold);
                }
            }

            .tags-content {
                margin-top: var(--space-8);
                padding-top: var(--space-6);
                border-top: 1px solid var(--color-border-light);

                .tags-title {
                    margin-bottom: var(--space-4);
                    font-size: 15px;
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);
                    display: flex;
                    align-items: center;
                    gap: var(--space-2);

                    .el-icon {
                        color: var(--color-primary);
                    }
                }

                .tags-list {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 10px;

                    .tag-item {
                        padding: var(--space-1) var(--space-4);
                        border-radius: var(--radius-xs);
                        font-size: var(--text-xs);
                        color: var(--color-primary-deep);
                        background: var(--tint-primary);
                        border: 1px solid var(--tint-primary-strong);
                        transition: background-color var(--duration-fast) var(--ease-out);

                        &:hover {
                            background: var(--tint-primary-strong);
                        }
                    }
                }
            }
        }
    }
}

@media (max-width: 768px) {
    .article-detail-page {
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

            .article-hero-card,
            .article-body-card {
                padding: var(--space-6);
            }

            .article-hero-card .article-title {
                font-size: var(--text-2xl);
            }
        }
    }
}
</style>
