<template>
    <div class="backend-layout">
        <el-container class="main-container">
            <Sidebar v-if="!isMobile" />
            <el-drawer
                v-else
                v-model="mobileSidebarVisible"
                direction="ltr"
                size="264px"
                :with-header="false"
                class="mobile-sidebar-drawer"
            >
                <Sidebar style="height: 100%" />
            </el-drawer>
        <el-container class="workspace-container">
            <el-header>
                <Navbar />
            </el-header>
            <el-main class="main-content">
                <router-view class="content-container"></router-view>
            </el-main>
        </el-container>
        </el-container>
    </div>
</template>
<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAdminStore } from '@/stores/admin'
import Sidebar from './Sidebar.vue'
import Navbar from './Navbar.vue'

const router = useRouter()
const route = useRoute()
const adminStore = useAdminStore()
const mobileQuery = window.matchMedia('(max-width: 900px)')
const isMobile = ref(mobileQuery.matches)
let desktopCollapsed = adminStore.isCollapse
if (isMobile.value) adminStore.isCollapse = true

const mobileSidebarVisible = computed({
    get: () => !adminStore.isCollapse,
    set: (visible) => { adminStore.isCollapse = !visible },
})
const updateViewport = () => {
    if (isMobile.value === mobileQuery.matches) return
    if (mobileQuery.matches) {
        desktopCollapsed = adminStore.isCollapse
        adminStore.isCollapse = true
    } else {
        adminStore.isCollapse = desktopCollapsed
    }
    isMobile.value = mobileQuery.matches
}
watch(() => route.path, () => {
    if (isMobile.value) adminStore.isCollapse = true
})

/* 挂载后预热其余后台页面的懒加载组件：
   开发模式下首次导航需现场编译大依赖（ECharts/富文本编辑器），点击时才不卡顿 */
onMounted(() => {
    mobileQuery.addEventListener('change', updateViewport)
    const back = router.options.routes.find(r => r.path === '/back')
    back?.children?.forEach(child => {
        if (typeof child.component === 'function') {
            Promise.resolve(child.component()).catch(() => {})
        }
    })
})
onUnmounted(() => mobileQuery.removeEventListener('change', updateViewport))
</script>
<style lang="scss" scoped>
.backend-layout {
    height: 100vh;
    background: var(--color-bg);

    .el-header {
        height: 64px !important;
        padding: 0;
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border-light);
    }
    .main-container {
        height: 100%;
        min-width: 0;
        .workspace-container {
            min-width: 0;
        }
        .el-main {
            background: var(--color-bg);
            padding: 0;
        }
        .content-container {
            /* 页面根元素自带内边距，这里不再干预（避免同元素上 padding 覆盖打架） */
            min-height: calc(100% - 64px);
        }
    }
}

:global(.mobile-sidebar-drawer .el-drawer__body) {
    padding: 0;
}

@media (max-width: 900px) {
    .backend-layout .main-container .content-container {
        box-sizing: border-box;
        min-width: 0;
        max-width: 100%;
    }
}
</style>
