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
                    <router-link to="/memory" class="nav-link" v-if="isLoggedIn">我的记忆</router-link>
                    <router-link to="/knowledge" class="nav-link">知识库</router-link>
                    <button type="button" class="privacy-link" @click="openPrivacy">隐私与数据</button>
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

        <!-- 首次使用前的透明度与同意说明。使用 localStorage 只记录同意版本，
             便于未来隐私政策更新后再次征求同意。 -->
        <el-dialog
            v-model="consentVisible"
            title="开始使用前，请先了解隐私说明"
            width="min(620px, calc(100vw - 32px))"
            :close-on-click-modal="false"
            :close-on-press-escape="false"
            :show-close="false"
            class="privacy-dialog"
        >
            <div class="privacy-intro">
                <p>我们会使用你主动提供的对话、情绪日记和记忆，为你提供连续的陪伴服务。请在继续前阅读并同意以下说明。</p>
                <div class="privacy-notice privacy-notice-warning">
                    <el-icon><Warning /></el-icon>
                    <div><strong>重要提示：不提供医学诊断</strong><span>解愠是 AI 心理健康陪伴工具，不能替代医生、心理治疗师或紧急服务，也不会给出医学诊断或处方。</span></div>
                </div>
                <ul class="privacy-points">
                    <li><strong>数据用途：</strong>仅用于生成回复、情绪分析、关怀跟进和记忆功能；连续七天每天的日记评分都低于 6/10 时，管理员会收到你的账号标识和跟进原因。你可以随时删除会话、日记、记忆和账号。</li>
                    <li><strong>数据保留：</strong>会话保留 365 天、日记保留 730 天；长期记忆在你删除前保留。到期数据会自动清理，删除操作会立即提交清理任务。</li>
                    <li><strong>管理员访问：</strong>仅在安全、故障排查或依法合规需要时访问，访问目的、人员和时间会留下审计记录，记录保留 730 天。</li>
                    <li><strong>危机情况：</strong>如果你或他人正处于危险中，请立即联系 110/120、当地危机热线或学校心理中心。</li>
                </ul>
                <button type="button" class="privacy-more" @click="privacyExpanded = !privacyExpanded">
                    {{ privacyExpanded ? '收起完整说明' : '查看完整隐私说明' }}
                </button>
                <div v-if="privacyExpanded" class="privacy-expanded">
                    <p>你可以在“我的记忆”页面查看和删除已保存的长期记忆。会话和情绪日记也支持单条删除；账号删除后，关联数据将进入不可恢复的清理流程。</p>
                    <p>我们会持续改进安全措施，并在隐私规则发生重要变化时重新征求你的同意。继续使用即表示你已阅读并同意当前隐私说明。</p>
                    <el-button v-if="isLoggedIn" type="danger" plain size="small" @click="handleDeleteAccount">删除我的账号及全部数据</el-button>
                </div>
                <el-checkbox v-model="consentChecked" class="privacy-checkbox">
                    我已阅读并同意隐私说明，了解以上风险和数据处理方式
                </el-checkbox>
            </div>
            <template #footer>
                <el-button v-if="canDismiss" @click="consentVisible = false">关闭</el-button>
                <el-button type="primary" :disabled="!consentChecked" @click="confirmConsent">同意并继续</el-button>
            </template>
        </el-dialog>
    </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessageBox, ElMessage } from 'element-plus'
import { Warning } from '@element-plus/icons-vue'
import { logout } from '@/api/admin'
import { updateNickname, getPrivacyConsent, getPrivacyPolicy, savePrivacyConsent, deleteAccount } from '@/api/frontend'
import { useRouter } from 'vue-router'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'

const router = useRouter()

const iconUrl = new URL('@/assets/images/机器人.png', import.meta.url).href
// 全站默认头像：黄猫（来自阿里巴巴矢量图标库）
const defaultAvatar = new URL('@/assets/images/default-avatar.svg', import.meta.url).href

const isLoggedIn = ref(false)
const userInfo = ref({})
const consentVisible = ref(false)
const consentChecked = ref(false)
const privacyExpanded = ref(false)
// 主动打开（如点导航"隐私与数据"）时允许直接关闭；首次使用的强提醒则必须勾选同意才能走
const canDismiss = ref(false)
// 兜底版本号；正常以 GET /privacy/policy 返回的为准，避免前后端各写一份导致漂移
const PRIVACY_CONSENT_VERSION = '2026-12-05'
const policyVersion = ref(PRIVACY_CONSENT_VERSION)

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

const openPrivacy = () => {
    privacyExpanded.value = true
    canDismiss.value = true
    consentChecked.value = localStorage.getItem('privacyConsentVersion') === policyVersion.value
    consentVisible.value = true
}

const confirmConsent = async () => {
    if (!consentChecked.value) return
    localStorage.setItem('privacyConsentVersion', policyVersion.value)
    localStorage.setItem('privacyConsentAt', new Date().toISOString())
    if (isLoggedIn.value) {
        try { await savePrivacyConsent(true, policyVersion.value) } catch { /* 网络恢复后可从隐私入口重试 */ }
    }
    consentVisible.value = false
    ElMessage.success('感谢你的理解，隐私设置已保存')
}

const handleDeleteAccount = async () => {
    try {
        await ElMessageBox.confirm('账号删除后，会话、日记、长期记忆和关联数据都无法恢复。确定继续吗？', '删除账号', {
            type: 'error', confirmButtonText: '永久删除', cancelButtonText: '取消',
        })
        await deleteAccount()
        localStorage.removeItem('token')
        localStorage.removeItem('userInfo')
        localStorage.removeItem('privacyConsentVersion')
        ElMessage.success('账号及数据已删除')
        router.push('/auth/login')
    } catch {
        // 取消/关闭不提示；接口失败已由请求拦截器统一报错
    }
}

onMounted(() => {
   isLoggedIn.value = localStorage.getItem('token') !== null
   try {
       userInfo.value = JSON.parse(localStorage.getItem('userInfo') || '{}')
   } catch {
       userInfo.value = {}
   }
   consentChecked.value = localStorage.getItem('privacyConsentVersion') === policyVersion.value
   consentVisible.value = !consentChecked.value
   if (isLoggedIn.value) {
       // 先对齐服务端的政策版本号，再校验同意记录，避免两处版本号各写各的
       getPrivacyPolicy()
           .then((policy) => {
               if (policy?.version) policyVersion.value = policy.version
           })
           .catch(() => {
               // 拿不到最新版本号就沿用兜底版本
           })
           .then(() => getPrivacyConsent())
           .then((consent) => {
               const accepted = consent?.policyVersion === policyVersion.value && !consent?.withdrawnAt
               consentChecked.value = accepted
               consentVisible.value = !accepted
               if (accepted) localStorage.setItem('privacyConsentVersion', policyVersion.value)
           })
           .catch(() => {
               // 后端暂时不可用时沿用本地同意记录，不阻断已同意用户访问。
           })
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

            .privacy-link {
                color: var(--color-text-secondary);
                font-size: 15px;
                font-weight: var(--font-weight-medium);
                text-decoration: none;
                padding: 9px 14px;
                border: 0;
                border-radius: var(--radius-md);
                background: transparent;
                cursor: pointer;
                font-family: inherit;
                transition: color var(--duration-base) var(--ease-out),
                            background-color var(--duration-base) var(--ease-out);

                &:hover {
                    color: var(--color-primary-deep);
                    background-color: var(--tint-primary);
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

:deep(.privacy-dialog) {
    .el-dialog__body {
        padding-top: 4px;
    }

    .privacy-intro {
        color: var(--color-text-secondary);
        font-size: var(--text-md);
        line-height: 1.7;

        > p {
            margin: 0 0 var(--space-4);
        }
    }

    .privacy-notice {
        display: flex;
        align-items: flex-start;
        gap: var(--space-3);
        padding: var(--space-4);
        margin-bottom: var(--space-4);
        border-radius: var(--radius-md);

        .el-icon {
            margin-top: 3px;
            color: var(--color-danger);
            flex-shrink: 0;
        }

        strong,
        span {
            display: block;
        }

        strong {
            color: var(--color-danger-text);
            margin-bottom: var(--space-1);
        }

        span {
            font-size: var(--text-sm);
            color: var(--color-text-secondary);
        }
    }

    .privacy-notice-warning {
        background: var(--tint-danger);
        border: 1px solid var(--tint-accent-strong);
    }

    .privacy-points {
        margin: 0 0 var(--space-3);
        padding-left: 20px;

        li {
            margin-bottom: var(--space-2);
        }
    }

    .privacy-more {
        border: 0;
        padding: 0;
        color: var(--color-primary-deep);
        background: transparent;
        cursor: pointer;
        font: inherit;
        font-size: var(--text-sm);
    }

    .privacy-expanded {
        margin-top: var(--space-3);
        padding: var(--space-3) var(--space-4);
        border-radius: var(--radius-sm);
        background: var(--color-surface-alt);
        font-size: var(--text-sm);

        p {
            margin: 0 0 var(--space-2);

            &:last-child {
                margin-bottom: 0;
            }
        }
    }

    .privacy-checkbox {
        display: flex;
        margin-top: var(--space-5);

        :deep(.el-checkbox__label) {
            white-space: normal;
            line-height: 1.5;
            color: var(--color-text-primary);
        }
    }
}

@media (max-width: 1100px) {
    .frontend-layout {
        .navbar-container {
            padding: var(--space-2) var(--space-4);
            flex-direction: column;
            align-items: stretch;
            gap: var(--space-2);

            .brand-section {
                flex-shrink: 0;
                white-space: nowrap;
            }

            .nav-section {
                min-width: 0;
                gap: var(--space-1);
                overflow-x: auto;
                padding-bottom: var(--space-1);

                > * {
                    flex-shrink: 0;
                    white-space: nowrap;
                }

                .nav-link {
                    padding: 7px 12px;
                    font-size: var(--text-sm);
                }
            }
        }
    }
}
</style>
