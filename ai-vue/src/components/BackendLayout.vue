<template>
    <div class="backend-layout">
        <el-container class="main-container">
            <Sidebar />
        <el-container>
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
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import Sidebar from './Sidebar.vue'
import Navbar from './Navbar.vue'

const router = useRouter()

/* 挂载后预热其余后台页面的懒加载组件：
   开发模式下首次导航需现场编译大依赖（ECharts/富文本编辑器），点击时才不卡顿 */
onMounted(() => {
    const back = router.options.routes.find(r => r.path === '/back')
    back?.children?.forEach(child => {
        if (typeof child.component === 'function') {
            Promise.resolve(child.component()).catch(() => {})
        }
    })
})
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
</style>
