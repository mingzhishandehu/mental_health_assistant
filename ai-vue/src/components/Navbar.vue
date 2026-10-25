<template>
    <div class="navbar">
        <div class="flex-box">
            <el-button text @click="handleCollapse" class="collapse-btn" title="切换侧边栏" aria-label="切换侧边栏">
                <el-icon><Expand /></el-icon>
            </el-button>
            <div class="title-area">
                <p class="page-title">{{ route.meta.title }}</p>
                <p class="page-date">{{ currentDate }}</p>
            </div>
        </div>
        <div class="flex-box">
            <ThemeSwitcher />
            <el-dropdown @command="handleCommand" trigger="click">
                <div class="user-card">
                    <el-avatar :src="userAvatar" :size="34" />
                    <div class="user-info">
                        <p class="user-name">{{ userName }}</p>
                        <p class="user-role">{{ userRoleText }}</p>
                    </div>
                    <el-icon class="arrow-icon"><ArrowDown /></el-icon>
                </div>
                <template #dropdown>
                    <el-dropdown-menu>
                        <el-dropdown-item command="rename">
                            <el-icon><EditPen /></el-icon>
                            修改昵称
                        </el-dropdown-item>
                        <el-dropdown-item command="logout" divided>
                            <el-icon><SwitchButton /></el-icon>
                            退出登录
                        </el-dropdown-item>
                    </el-dropdown-menu>
                </template>
            </el-dropdown>
        </div>
    </div>
</template>
<script setup>
import { ref, computed } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { useRouter, useRoute } from 'vue-router'
import { ElMessageBox, ElMessage } from 'element-plus'
import { logout } from '@/api/admin'
import { updateNickname } from '@/api/frontend'
import { SwitchButton, EditPen, Expand, ArrowDown } from '@element-plus/icons-vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'

const router = useRouter()
const route = useRoute()

const currentDate = computed(() => {
    const now = new Date()
    const weekDays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
    return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${weekDays[now.getDay()]}`
})

const userInfo = computed(() => {
    try {
        return JSON.parse(localStorage.getItem('userInfo') || '{}')
    } catch {
        return {}
    }
})

const userName = computed(() => userInfo.value.nickname || userInfo.value.username || userInfo.value.email || '管理员')
const userRoleText = computed(() => userInfo.value.userType === 2 ? '管理员' : '用户')
// 默认头像：黄猫（与前台一致）
const defaultAvatar = new URL('@/assets/images/default-avatar.svg', import.meta.url).href
const userAvatar = computed(() => userInfo.value.avatar || defaultAvatar)

/**
 * 修改自己的昵称。
 *
 * 保存后直接 `location.reload()`，而不是局部更新显示 ——
 * 昵称在导航栏、侧边栏、聊天页等多处出现，而它们各自从 localStorage
 * 或自己的 ref 里读（项目里没有统一的 user store）。
 * 逐个改要碰四五个组件，还容易漏掉某一处；reload 一次就全都对上了。
 * 昵称是**极低频**操作，刷新一次完全可以接受。
 */
const handleRename = () => {
    ElMessageBox.prompt('给自己起个称呼', '修改昵称', {
        inputValue: userInfo.value.nickname || userInfo.value.username || '',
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
            // 区分"用户取消"和"真失败"：一刀切吞掉的话，保存失败会静默无反应
            if (action !== 'cancel' && action !== 'close') {
                ElMessage.error('修改失败，请稍后再试')
            }
        })
}

const handleCommand = (command) => {
    if (command === 'rename') {
        handleRename()
        return
    }
    if (command === 'logout') {
        ElMessageBox.confirm('确定退出登录吗？', '退出确认', {
            confirmButtonText: '确定',
            cancelButtonText: '取消',
            type: 'warning',
            confirmButtonClass: 'el-button--danger'
        }).then(() => {
            logout().then(() => {
                localStorage.removeItem('token')
                localStorage.removeItem('userInfo')
                router.push('/auth/login')
            })
        })
    }
}

const handleCollapse = () => {
    useAdminStore().toggleCollapse()
}
</script>
<style lang="scss" scoped>
.navbar {
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--space-6);
    background: var(--color-surface);

    .flex-box {
        display: flex;
        align-items: center;
        gap: var(--space-4);
    }

    .collapse-btn {
        color: var(--color-text-muted);
        font-size: 18px;
        padding: var(--space-2);
        border-radius: var(--radius-sm);

        &:hover {
            color: var(--color-primary-deep);
            background: var(--tint-primary);
        }
    }

    .title-area {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .page-title {
        font-size: var(--text-lg);
        font-weight: var(--font-weight-semibold);
        color: var(--color-text-primary);
        line-height: 1.3;
        margin: 0;
    }

    .page-date {
        font-size: var(--text-xs);
        color: var(--color-text-muted);
        margin: 0;
    }

    .user-card {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        cursor: pointer;
        padding: var(--space-2) var(--space-4);
        border-radius: var(--radius-md);
        transition: background-color var(--duration-fast) var(--ease-out);

        &:hover {
            background: var(--color-surface-alt);
        }

        .user-info {
            display: flex;
            flex-direction: column;
            line-height: 1.2;
        }

        .user-name {
            font-size: var(--text-md);
            font-weight: var(--font-weight-semibold);
            color: var(--color-text-primary);
            margin: 0;
        }

        .user-role {
            font-size: var(--text-xs);
            color: var(--color-text-muted);
            margin: 0;
        }

        .arrow-icon {
            color: var(--color-text-muted);
            font-size: var(--text-xs);
        }
    }
}

@media (max-width: 900px) {
    .navbar {
        padding: 0 var(--space-3);
        gap: var(--space-2);

        .flex-box {
            min-width: 0;
            gap: var(--space-2);
        }

        .title-area { min-width: 0; }
        .page-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .page-date { display: none; }
        .user-card { padding: var(--space-1); }
        .user-card .user-info { display: none; }
        .collapse-btn { flex-shrink: 0; }
    }
}
</style>
