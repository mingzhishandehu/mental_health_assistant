<template>
    <div class="frontend-layout">
        <header class="navbar-wrapper">
            <div class="navbar-container">
                <div class="brand-section">
                    <el-image style="width: 42px; height: 42px" :src="iconUrl" alt="品牌logo" class="brand-logo" />
                    <h1 class="brand-name">解愠</h1>
                </div>
                <nav class="nav-section">
                    <router-link to="/" class="nav-link">首页</router-link>
                    <router-link to="/consultation" class="nav-link" v-if="isLoggedIn">AI咨询</router-link>
                    <router-link to="/emotion-diary" class="nav-link" v-if="isLoggedIn">情绪日记</router-link>
                    <router-link to="/knowledge" class="nav-link">知识库</router-link>
                    <ThemeSwitcher class="theme-switcher" />
                    <template v-if="isLoggedIn">
                        <!-- 点头像改昵称。这个场景下比别处更需要它：
                             有人不想在一个显示真名的地方谈自己的状态。 -->
                        <div class="user-chip" :title="`${displayName} —— 点击修改昵称`" @click="handleRename">
                            <el-avatar :size="32" :src="avatarUrl" alt="用户头像" />
                            <span class="user-name">{{ displayName }}</span>
                        </div>
                        <button class="logout-btn" @click="handleLogout">退出登录</button>
                    </template>
                    <template v-else>
                        <router-link to="/auth/login" class="nav-link">登录</router-link>
                        <router-link to="/auth/register" class="nav-link nav-link-cta">
                            注册
                        </router-link>
                    </template>
                </nav>
            </div>
        </header>
        <div class="main-content">
            <router-view></router-view>
        </div>
        <div class="footer-container">
            <div class="footer-content">
                <div class="footer-brand">
                    <el-image style="width: 32px; height: 32px" :src="iconUrl" alt="品牌logo" />
                    <span>解愠 · AI 心理健康助手</span>
                </div>
                <p>&copy; 2026 解愠 · 温暖陪伴每一天</p>
            </div>
        </div>
    </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessageBox, ElMessage } from 'element-plus'
import { logout } from '@/api/admin'
import { updateNickname } from '@/api/frontend'
import { useRouter } from 'vue-router'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'

const router = useRouter()

const iconUrl = new URL('@/assets/images/机器人.png', import.meta.url).href
// 全站默认头像：黄猫（来自阿里巴巴矢量图标库）
const defaultAvatar = new URL('@/assets/images/default-avatar.svg', import.meta.url).href

const isLoggedIn = ref(false)
const userInfo = ref({})

// 展示名：昵称 > 用户名 > 邮箱
const displayName = computed(() => {
    const u = userInfo.value || {}
    return u.nickname?.trim() || u.username || u.email || '用户'
})
const avatarUrl = computed(() => userInfo.value?.avatar || defaultAvatar)

/**
 * 修改自己的昵称。
 *
 * 保存后 `location.reload()`：昵称在导航栏、聊天页、后台等多处出现，
 * 各处分别从 localStorage 或本地 ref 读取（项目里没有统一的 user store）。
 * 逐个改要碰四五个组件、还容易漏；reload 一次全都对上了。
 * 昵称是极低频操作，刷新一次完全可以接受。
 */
const handleRename = () => {
    ElMessageBox.prompt('给自己起个称呼', '修改昵称', {
        inputValue: userInfo.value?.nickname || userInfo.value?.username || '',
        inputPlaceholder: '最多 20 个字',
        confirmButtonText: '保存',
        cancelButtonText: '取消',
        inputValidator: (value) => {
            const text = (value || '').trim()
            if (!text) return '昵称不能为空'
            if (text.length > 20) return '最多 20 个字'
            return true
        },
    })
        .then(({ value }) => updateNickname(value.trim()))
        .then(() => {
            ElMessage.success('昵称已更新')
            window.location.reload()
        })
        .catch((action) => {
            // 区分"用户取消"和"真失败" —— 一刀切吞掉会让保存失败静默无反应
            if (action !== 'cancel' && action !== 'close') {
                ElMessage.error('修改失败，请稍后再试')
            }
        })
}

// 登出
const handleLogout = () => {
    logout().then(() => {
        // 清除缓存
        localStorage.removeItem('token')
        localStorage.removeItem('userInfo')
        // 跳转到登录页
        router.push('/auth/login')
    })
}

onMounted(() => {
   isLoggedIn.value = localStorage.getItem('token') !== null
   try {
       userInfo.value = JSON.parse(localStorage.getItem('userInfo') || '{}')
   } catch {
       userInfo.value = {}
   }
})
</script>
<style scoped lang="scss">
.frontend-layout {
    background-color: var(--color-bg);
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    font-family: var(--font-family);
    color: var(--color-text-primary);

    /* 吸顶实色导航栏（无毛玻璃） */
    .navbar-wrapper {
        position: sticky;
        top: 0;
        z-index: 100;
        background: var(--color-surface);
        border-bottom: 1px solid var(--color-border-light);
    }

    .navbar-container {
        max-width: 1200px;
        margin: 0 auto;
        padding: var(--space-3) var(--space-6);
        display: flex;
        align-items: center;
        justify-content: space-between;

        .brand-section {
            display: flex;
            align-items: center;
            gap: 10px;

            .brand-name {
                margin: 0;
                font-size: 22px;
                font-weight: var(--font-weight-semibold);
                letter-spacing: 2px;
                color: var(--color-text-primary);
            }
        }

        .nav-section {
            display: flex;
            align-items: center;
            gap: var(--space-2);

            .nav-link {
                color: var(--color-text-secondary);
                font-size: 15px;
                font-weight: var(--font-weight-medium);
                text-decoration: none;
                padding: 9px 20px;
                border-radius: var(--radius-md);
                transition: color var(--duration-base) var(--ease-out),
                            background-color var(--duration-base) var(--ease-out);

                &:hover {
                    color: var(--color-primary-deep);
                    background-color: var(--tint-primary);
                }

                &.router-link-exact-active {
                    color: var(--color-primary-deep);
                    background: var(--tint-primary);
                    font-weight: var(--font-weight-semibold);
                }

                &.nav-link-cta {
                    color: var(--color-text-inverse);
                    background: var(--color-primary);

                    &:hover {
                        color: var(--color-text-inverse);
                        background: var(--color-primary-deep);
                    }
                }
            }

            .logout-btn {
                color: var(--color-text-muted);
                font-size: var(--text-md);
                background: transparent;
                border: none;
                padding: 9px 20px;
                border-radius: var(--radius-md);
                cursor: pointer;
                font-family: inherit;
                transition: color var(--duration-base) var(--ease-out),
                            background-color var(--duration-base) var(--ease-out);

                &:hover {
                    color: var(--color-danger-text);
                    background: var(--tint-danger);
                }
            }

            .user-chip {
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: var(--space-2);
                padding: var(--space-1) var(--space-4) var(--space-1) var(--space-1);
                border-radius: var(--radius-md);
                background: var(--tint-primary);
                cursor: default;

                .el-avatar {
                    flex-shrink: 0;
                }

                .user-name {
                    max-width: 140px;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                    font-size: var(--text-md);
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);
                }
            }
        }
    }

    .main-content {
        flex: 1;

        // 「切换页面时页脚闪一下」的修复。
        //
        // 成因：flex:1 的内容区**即使里面是空的也会撑满剩余空间**，
        // 而 .frontend-layout 只有 min-height:100vh —— 所以切换瞬间
        // （新页面数据还没回来、内容是空的）页面总高恰好等于一屏，
        // 页脚就正好落在视口底部被看见；等数据回来撑开高度，页脚又被推走。
        //
        // 让内容区**至少占满一屏**，这样 "navbar + 内容区 + footer" 必然超过 100vh，
        // 页脚始终待在首屏之外，不会因为内容到没到而忽隐忽现。
        //
        // 这里试过 `calc(100vh - 120px)`（想着减掉 navbar 和 footer 的高度、留白少一点），
        // 但那是在**估算**那两个高度 —— 估小了就还是会露。既然目标是"绝不再露"，
        // 就别留这个不确定性：多出来的那点留白（内容不足一屏时）远比反复闪一下便宜。
        min-height: 100vh;
    }

    .footer-container {
        background: var(--color-footer-bg);
        padding: var(--space-7) 0;

        .footer-content {
            max-width: 1200px;
            margin: 0 auto;
            padding: 0 var(--space-6);
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: var(--space-3);

            .footer-brand {
                display: flex;
                align-items: center;
                gap: 10px;
                // footer 的底色在四套主题里都是深色，文字必须跟着底色走、
                // 不能跟着主题走 —— 用 --color-text-primary 会在浅色主题下
                // 变成深字配深底，整行看不见。
                color: var(--color-footer-text);
                font-size: 15px;
                font-weight: var(--font-weight-semibold);
                letter-spacing: 1px;
            }

            p {
                // 同上：这一行原本用 --color-text-muted（浅色主题下是深灰），
                // 落在深色页脚上对比度很低。换成配套的浅色次要文字。
                color: var(--color-footer-text-muted);
                font-size: var(--text-sm);
                margin: 0;
                // 这里原来有 letter-spacing: 1px —— 在 13px 的中文小字上，
                // 逐字加 1px 字距会让字间空隙显得忽大忽小，某些字看着就像被挤扁了。
                // 版权行不需要靠字距撑气氛，去掉更干净。
                //
                // 注意没有在这里覆盖 font-family：--font-family 里 mac 字体在前、
                // Windows 字体在后，这个顺序是对的（各平台各取所需）。
                // 把 'Microsoft YaHei' 提前看着能"修 Windows"，但会让装了 Office 的 mac
                // 也去用雅黑 —— 为了一个还没定位准的问题去破坏另一端的适配，不值。
            }
        }
    }
}

@media (max-width: 640px) {
    .frontend-layout {
        .navbar-container {
            padding: var(--space-2) var(--space-4);

            .nav-section {
                gap: var(--space-1);

                .nav-link {
                    padding: 7px 12px;
                    font-size: var(--text-sm);
                }
            }
        }
    }
}
</style>
