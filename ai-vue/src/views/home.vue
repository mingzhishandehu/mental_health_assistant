<template>
    <div class="home-page">
        <!-- 首屏 Hero -->
        <section class="hero">
            <div class="hero-content">
                <div class="text-column">
                    <span class="badge">AI 心理陪伴 · 随时倾听</span>

                    <h1 class="title">
                        一次温暖的对话<br />
                        <span class="title-highlight">化孤独为慰藉</span>
                    </h1>

                    <p class="description">
                        每个深夜，每个焦虑的时刻，我们都在这里。不必独自承受，让心与心的连接温暖你的每一天。
                    </p>

                    <div class="hero-actions">
                        <button class="btn btn-primary" @click="goToConsultation">
                            <span>开始倾诉，获得陪伴</span>
                            <el-icon class="btn-icon"><ArrowRight /></el-icon>
                        </button>
                        <button class="btn btn-ghost" @click="goToDiary">
                            <span>记录心情，释放情感</span>
                        </button>
                    </div>

                    <div class="trust-badges">
                        <div class="trust-item">
                            <el-icon><Lock /></el-icon>
                            <span>隐私保护</span>
                        </div>
                        <div class="trust-item">
                            <el-icon><Clock /></el-icon>
                            <span>24 小时在线</span>
                        </div>
                        <div class="trust-item">
                            <el-icon><ChatDotRound /></el-icon>
                            <span>温暖回应</span>
                        </div>
                    </div>
                </div>

                <div class="visual-column">
                    <div class="robot-orbit">
                        <div class="robot-plate" aria-hidden="true"></div>
                        <div class="robot-ring" aria-hidden="true"></div>
                        <div class="robot-core">
                            <el-image :src="iconUrl" alt="解愠 AI助手" class="robot-image" />
                        </div>
                    </div>

                    <div class="floating-card card-emotion">
                        <div class="card-icon emotion-icon">
                            <el-icon><Sunrise /></el-icon>
                        </div>
                        <div class="card-body">
                            <div class="card-label">情绪识别</div>
                            <div class="card-value">实时关怀</div>
                        </div>
                    </div>

                    <div class="floating-card card-safe">
                        <div class="card-icon safe-icon">
                            <el-icon><FirstAidKit /></el-icon>
                        </div>
                        <div class="card-body">
                            <div class="card-label">安全预警</div>
                            <div class="card-value">风险守护</div>
                        </div>
                    </div>
                </div>
            </div>
        </section>

        <!-- 成长故事轮播 -->
        <GrowthStories />
    </div>
</template>

<script setup>
import { useRouter } from 'vue-router'
import GrowthStories from '@/components/GrowthStories.vue'
import { ArrowRight, Lock, Clock, ChatDotRound, Sunrise, FirstAidKit } from '@element-plus/icons-vue'

const router = useRouter()
const iconUrl = new URL('@/assets/images/robot-fill.png', import.meta.url).href

const goToConsultation = () => {
    router.push('/consultation')
}

const goToDiary = () => {
    router.push('/emotion-diary')
}
</script>

<style scoped lang="scss">
.home-page {
    background: var(--color-bg);
    color: var(--color-text-primary);
}

.hero {
    position: relative;
    overflow: hidden;
    min-height: calc(100vh - 130px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-16) var(--space-6);
    /* 同色系极淡过渡：主色淡晕沉在暖米底上 */
    background:
        radial-gradient(ellipse at 18% 28%, var(--tint-primary) 0%, transparent 52%),
        radial-gradient(ellipse at 82% 75%, var(--tint-sand) 0%, transparent 46%),
        var(--color-bg);
}

.hero-content {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 1200px;
    display: grid;
    grid-template-columns: 1.05fr 0.95fr;
    gap: var(--space-16);
    align-items: center;
}

/* 文案列 */
.text-column {
    max-width: 560px;
}

.badge {
    display: inline-flex;
    align-items: center;
    padding: var(--space-2) var(--space-4);
    margin-bottom: var(--space-6);
    font-size: var(--text-sm);
    letter-spacing: 1px;
    color: var(--color-primary-deep);
    background: var(--color-surface);
    border: 1px solid var(--tint-primary-strong);
    border-radius: var(--radius-md);
}

.title {
    font-size: var(--text-hero);
    font-weight: var(--font-weight-semibold);
    line-height: 1.3;
    letter-spacing: 1px;
    margin-bottom: var(--space-5);
    color: var(--color-text-primary);
}

.title-highlight {
    color: var(--color-accent-deep);
}

.description {
    font-size: var(--text-lg);
    line-height: var(--leading-loose);
    color: var(--color-text-secondary);
    max-width: 480px;
    margin-bottom: var(--space-8);
}

/* 按钮组 */
.hero-actions {
    display: flex;
    gap: var(--space-4);
    flex-wrap: wrap;
    margin-bottom: var(--space-10);
}

.hero-actions .btn {
    padding: var(--space-4) var(--space-7);
    font-size: var(--text-md);
}

.hero-actions .btn-ghost {
    background: var(--color-surface);
    color: var(--color-primary-deep);
    border-color: var(--tint-primary-strong);
}

.btn-icon {
    transition: transform var(--duration-base) var(--ease-out);
}

.btn-primary:hover .btn-icon {
    transform: translateX(3px);
}

/* 信任标签 */
.trust-badges {
    display: flex;
    gap: var(--space-7);
    flex-wrap: wrap;
}

.trust-item {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
    color: var(--color-text-muted);
}

.trust-item .el-icon {
    font-size: 16px;
    color: var(--color-primary);
}

/* 视觉列 */
.visual-column {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 420px;
}

.robot-orbit {
    position: relative;
    width: 320px;
    height: 320px;
    display: flex;
    align-items: center;
    justify-content: center;
}

/* 静态暖沙底圆盘 + 细描边圆环，替代原动态光晕/旋转轨道 */
.robot-plate {
    position: absolute;
    width: 280px;
    height: 280px;
    border-radius: 50%;
    background: var(--tint-sand);
}

.robot-ring {
    position: absolute;
    width: 320px;
    height: 320px;
    border-radius: 50%;
    border: 1px solid var(--tint-primary-strong);
}

.robot-core {
    position: relative;
    width: 180px;
    height: 180px;
    border-radius: 50%;
    background: var(--color-surface);
    border: 1px solid var(--color-border-light);
    box-shadow: var(--shadow-card);
    display: flex;
    align-items: center;
    justify-content: center;
}

.robot-image {
    width: 90px;
    height: 90px;
    object-fit: contain;
}

/* 浮动信息卡（静态定位） */
.floating-card {
    position: absolute;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    background: var(--color-surface);
    border: 1px solid var(--color-border-light);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-card);
}

.card-emotion {
    top: 12%;
    right: 0;
}

.card-safe {
    bottom: 16%;
    left: 0;
}

.card-icon {
    width: 40px;
    height: 40px;
    border-radius: var(--radius-md);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 18px;
    color: var(--color-text-inverse);
}

.emotion-icon {
    background: var(--color-primary);
}

.safe-icon {
    background: var(--color-accent);
}

.card-label {
    font-size: var(--text-xs);
    color: var(--color-text-muted);
    margin-bottom: 2px;
}

.card-value {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-primary);
}

/* 响应式 */
@media (max-width: 960px) {
    .hero {
        padding: var(--space-12) var(--space-5);
    }

    .hero-content {
        grid-template-columns: 1fr;
        gap: var(--space-12);
        text-align: center;
    }

    .text-column {
        max-width: 100%;
        order: 1;
    }

    .visual-column {
        order: 0;
        min-height: 300px;
    }

    .description {
        margin-left: auto;
        margin-right: auto;
    }

    .hero-actions,
    .trust-badges {
        justify-content: center;
    }

    .robot-orbit {
        width: 260px;
        height: 260px;
    }

    .robot-plate {
        width: 230px;
        height: 230px;
    }

    .robot-ring {
        width: 260px;
        height: 260px;
    }

    .robot-core {
        width: 140px;
        height: 140px;
    }

    .robot-image {
        width: 70px;
        height: 70px;
    }

    .card-emotion {
        top: 0;
        right: -10px;
    }

    .card-safe {
        bottom: 8%;
        left: -10px;
    }
}

@media (max-width: 480px) {
    .hero {
        min-height: auto;
        padding: var(--space-10) var(--space-4);
    }

    .btn {
        width: 100%;
    }

    .hero-actions {
        flex-direction: column;
    }

    .trust-badges {
        gap: var(--space-4);
        justify-content: center;
    }

    .floating-card {
        padding: var(--space-2) var(--space-4);
    }

    .card-emotion {
        right: -5px;
    }

    .card-safe {
        left: -5px;
    }
}
</style>
