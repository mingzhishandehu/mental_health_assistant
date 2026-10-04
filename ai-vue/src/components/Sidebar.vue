<template>
    <el-aside :width="isCollapse ? '64px' : '264px'">
        <el-menu
            :collapse="isCollapse"
            :collapse-transition="false"
            :default-active="activePath"
            class="menu-style"
            @select="handleSelect"
        >
            <div class="brand">
                <el-image style="width: 44px; height: 44px; margin-right: 10px;" :src="iconUrl" alt="心理健康AI助手 logo" />
                <div v-show="!isCollapse" class="info-card">
                    <h1 class="brand-title">解愠</h1>
                    <p class="brand-subtitle">管理后台</p>
                </div>
            </div>
            <el-menu-item v-for="item in menuRoutes" :key="item.path" :index="item.path">
                <el-icon><component :is="menuIcon(item)" /></el-icon>
                <template #title>
                    <span>{{ item.meta.title }}</span>
                    <!-- 有待处理预警时挂一个红色计数徽标。
                         只对「高危预警」这一项生效（按 path 判断），不放宽成所有菜单项。 -->
                    <span
                        v-if="item.path === '/back/crisis-alerts' && crisisPending > 0"
                        class="crisis-badge"
                    >
                        {{ crisisPending > 99 ? '99+' : crisisPending }}
                    </span>
                </template>
            </el-menu-item>
        </el-menu>
    </el-aside>
</template>
<script setup>
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAdminStore } from '@/stores/admin'
import { getCrisisPendingCount } from '@/api/admin'
// Warning 是感叹号三角标，和其余菜单项同属 Element Plus 内置图标，视觉上是一套
import { PieChart, ChatLineSquare, Message, User, Document, Warning } from '@element-plus/icons-vue'

const router = useRouter()
const route = useRoute()

const iconUrl = new URL('@/assets/images/机器人.png', import.meta.url).href

const isCollapse = computed(() => useAdminStore().isCollapse)

/* 路由 meta.icon 存的是图标名字符串，运行时 :is 需要组件对象，这里显式映射。
   ★ 加新页面时**必须在下面这张表里注册图标** —— meta 里只写名字是不够的，
     漏注册的话图标会静默地不显示（:is 拿到 undefined，Vue 不报错）。 */
const ICON_MAP = { PieChart, ChatLineSquare, Message, User, Document, Warning }
const menuIcon = (item) => ICON_MAP[item.meta.icon]

/* 高危预警的待处理数量。侧边栏是常驻的，所以在这里轮询一次就够，
   不必让每个页面各轮一份。 */
const crisisPending = ref(0)
let pendingTimer = null

const pollCrisis = async () => {
    try {
        const res = await getCrisisPendingCount()
        crisisPending.value = Number(res?.count ?? 0)
    } catch {
        /* 轮询失败静默：不能因为一次请求失败就让侧边栏弹提示 */
    }
}

onMounted(() => {
    pollCrisis()
    pendingTimer = setInterval(pollCrisis, 15_000)
})

onUnmounted(() => {
    if (pendingTimer) clearInterval(pendingTimer)
})

/* 子路由 path 是相对路径（如 'dashboard'），菜单 index 需要与 route.path 完全一致才能常亮 */
const menuRoutes = computed(() => {
    const backRoute = router.options.routes.find(r => r.path === '/back')
    return (backRoute?.children || []).map(item => ({ ...item, path: '/back/' + item.path }))
})

const activePath = computed(() => route.path)

/* 手动接管跳转：点击当前页菜单项时忽略，避免重复导航与页面重载感 */
const handleSelect = (index) => {
    if (index === route.path) return
    router.push(index)
}
</script>
<style lang="scss" scoped>
.el-aside {
    background: var(--color-surface);
    transition: width var(--duration-slow) var(--ease-out);
    border-right: 1px solid var(--color-border-light);
}

.menu-style {
    height: 100%;
    background: var(--color-surface);
    border-right: none;

    .brand {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: var(--space-7) var(--space-4);
        background: var(--tint-primary);
        border-bottom: 1px solid var(--color-border-light);

        .info-card {
            .brand-title {
                font-size: var(--text-2xl);
                font-weight: var(--font-weight-semibold);
                margin-bottom: var(--space-1);
                color: var(--color-text-primary);
                letter-spacing: 3px;
            }
            .brand-subtitle {
                font-size: var(--text-xs);
                color: var(--color-text-muted);
                letter-spacing: 1px;
            }
        }
    }

    :deep(.el-menu) {
        background: transparent;
        border-right: none;
        padding: var(--space-3) 10px;
    }
    :deep(.el-menu-item) {
        color: var(--color-text-secondary);
        border-radius: var(--radius-sm);
        margin: var(--space-2) var(--space-2);
        height: 46px;
        transition: background-color var(--duration-fast) var(--ease-out),
                    color var(--duration-fast) var(--ease-out);

        &:hover {
            background: var(--color-surface-alt);
            color: var(--color-text-primary);
        }
        /* 当前页菜单项常亮：低饱和鼠尾草底 + 深绿文字，柔和标识 */
        &.is-active {
            background: var(--tint-primary);
            color: var(--color-primary-deep);
            font-weight: var(--font-weight-semibold);
        }

        .el-icon {
            color: inherit;
        }
    }
}

/* 高危预警的计数徽标。
   它在 el-menu-item 的 title 插槽里，属于本组件的作用域，所以不用 :deep。
   红底白字是固定的语义色（危险），不跟随主题变 —— 和页脚那对颜色同理：
   底色是固定的，字色就不该跟着主题走，否则浅色主题下会变成红底深字看不清。
   这里 --el-color-white 是常量，不随主题变。 */
.crisis-badge {
    display: inline-block;
    margin-left: 6px;
    padding: 0 6px;
    min-width: 18px;
    height: 18px;
    line-height: 18px;
    text-align: center;
    border-radius: 9px;
    font-size: 11px;
    font-weight: var(--font-weight-medium);
    color: var(--el-color-white);
    background: var(--el-color-danger);
    vertical-align: middle;
}
</style>
