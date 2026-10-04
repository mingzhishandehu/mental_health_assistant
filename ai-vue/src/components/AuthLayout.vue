<template>
    <div class="auth-layout">
        <div class="left-section">
            <div class="deco-circle deco-1" aria-hidden="true"></div>
            <div class="deco-circle deco-2" aria-hidden="true"></div>
            <div class="deco-circle deco-3" aria-hidden="true"></div>
            <div class="content">
                <div class="robot">
                    <el-image style="width: 90px;height:90px" :src="iconUrl" alt="心理AI助手" />
                </div>
                <h2 class="title">解愠</h2>
                <p class="text">每个深夜，每个焦虑的时刻，我们都在这里。不必独自承受，让心与心的连接温暖你的每一天。</p>
            </div>
        </div>
        <div class="right-section">
            <router-view></router-view>
        </div>
    </div>
</template>

<script setup>
const iconUrl = new URL('@/assets/images/robot-fill.png', import.meta.url).href
</script>

<style scoped lang="scss">
.auth-layout {
    display: flex;
    min-height: 100vh;
    background: var(--color-bg);

    .left-section {
        position: relative;
        overflow: hidden;
        display: flex;
        justify-content: center;
        align-items: center;
        flex: 1;
        /* 实色品牌面板：鼠尾草深色，无渐变无模糊 */
        background: var(--color-primary-deep);
        min-height: 100vh;

        /* 静态装饰圆（无动画） */
        .deco-circle {
            position: absolute;
            border-radius: 50%;
            pointer-events: none;
            background: var(--tint-inverse);
        }
        .deco-1 {
            width: 420px;
            height: 420px;
            top: -140px;
            left: -120px;
        }
        .deco-2 {
            width: 300px;
            height: 300px;
            bottom: -110px;
            right: -80px;
        }
        .deco-3 {
            width: 160px;
            height: 160px;
            top: 42%;
            right: 8%;
        }

        .content {
            position: relative;
            z-index: 1;
            display: flex;
            flex-direction: column;
            justify-content: center;
            align-items: center;
            padding: 0 var(--space-12);

            .robot {
                display: flex;
                justify-content: center;
                align-items: center;
                width: 170px;
                height: 170px;
                margin-bottom: var(--space-7);
                border-radius: 50%;
                border: 1px solid var(--tint-inverse);
                background: var(--tint-inverse);
            }
            .title {
                margin-bottom: var(--space-4);
                font-size: var(--text-hero);
                font-weight: var(--font-weight-semibold);
                letter-spacing: 8px;
                color: var(--color-text-inverse);
            }
            .text {
                max-width: 420px;
                font-size: 15px;
                line-height: 2;
                color: var(--color-text-inverse);
                opacity: 0.88;
                text-align: center;
            }
        }
    }

    .right-section {
        display: flex;
        justify-content: center;
        align-items: center;
        flex: 1;
        min-height: 100vh;
        overflow-y: auto;
        background: var(--color-bg);
        padding: var(--space-8);
    }
}

@media (max-width: 860px) {
    .auth-layout .left-section {
        display: none;
    }
}
</style>
