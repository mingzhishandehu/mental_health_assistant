import { createRouter, createWebHistory } from 'vue-router'
import BackendLayout from '@/components/BackendLayout.vue'
import AuthLayout from '@/components/AuthLayout.vue'
import FrontendLayout from '@/components/FrontendLayout.vue'


// 路由配置
const backendRoutes = [
    {
        path: '/back',
        redirect: '/back/dashboard',
        component: BackendLayout,
        children: [
            // 放在第一位：这是唯一一个"可能需要立刻有人响应"的页面，
            // 不该埋在菜单深处。
            {
                path: 'crisis-alerts',
                component: () => import('@/views/crisisAlerts.vue'),
                meta: {
                    title: '高危预警',
                    icon: 'Warning'
                }
            },
            {
                path: 'dashboard',
                component: () => import('@/views/dashboard.vue'),
                meta: {
                    title: '数据分析',
                    icon: 'PieChart'
                }
            },
            {
                path: 'knowledge',
                component: () => import('@/views/knowledge.vue'),
                meta: {
                    title: '知识文章',
                    icon: 'ChatLineSquare'
                }
            },
            {
                path: 'documents',
                component: () => import('@/views/knowledgeDocuments.vue'),
                meta: {
                    title: '文档知识库',
                    icon: 'Document'
                }
            },
            {
                path: 'consultations',
                component: () => import('@/views/consultations.vue'),
                meta: {
                    title: '咨询记录',
                    icon: 'Message'
                }
            },
            {
                path: 'emotional',
                component: () => import('@/views/emotional.vue'),
                meta: {
                    title: '情绪日志',
                    icon: 'User'
                }
            }
        ]
    },
    {
        path: '/auth',
        component: AuthLayout,
        children: [
            {
                path: 'login',
                component: () => import('@/views/login.vue'),
                meta: {
                    title: '登录'
                }
            },
            {
                path: 'register',
                component: () => import('@/views/register.vue'),
                meta: {
                    title: '注册'
                }
            }
        ]
    }
]

const frontendRoutes = [
    {
        path: '/',
        component: FrontendLayout,
        children: [
            {
                path: '',
                component: () => import('@/views/home.vue')
            },
            {
                path: 'consultation',
                component: () => import('@/views/consultation.vue'),
                meta: {
                    requiresAuth: true
                }
            },
            {
                path: 'emotion-diary',
                component: () => import('@/views/emotionDiary.vue'),
                meta: {
                    requiresAuth: true
                }
            },
            {
                path: 'memory',
                component: () => import('@/views/memory.vue'),
                meta: {
                    requiresAuth: true
                }
            },
            {
                path: 'knowledge',
                component: () => import('@/views/frontendKnowledge.vue')
            },
            {
                path: 'knowledge/article/:id',
                component: () => import('@/views/articleDetail.vue'),
                props: true
            }
        ]
    }
]

const router = createRouter({
    history: createWebHistory(),
    routes: [ ...backendRoutes, ...frontendRoutes],

    // 切换路由时怎么处理滚动位置。
    //
    // 不配这个的话滚动位置会被**保持**：从长页面（比如知识库列表）切到短页面时，
    // 原来的滚动位置超出了新页面的高度，浏览器就把它贴到底 ——
    // 表现就是"切换瞬间页脚闪一下"（过了那一帧，内容撑开高度，页脚又被顶走）。
    //
    // savedPosition 是浏览器前进/后退时上一页的位置：
    // 用户按返回键时希望回到刚才看的地方，那种情况下要恢复而不是回到顶部。
    scrollBehavior(to, from, savedPosition) {
        return savedPosition || { top: 0 }
    }
})

// 路由前置守卫
router.beforeEach((to, from, next) => {
    const token = localStorage.getItem('token')
    const requiresAuth = to.matched.some(record => record.meta.requiresAuth)

    if (!token) {
        if (to.path.startsWith('/back') || requiresAuth) {
            next('/auth/login')
        } else {
            next()
        }
        return
    }

    let userInfo
    try {
        userInfo = JSON.parse(localStorage.getItem('userInfo'))
    } catch (error) {
        userInfo = null
    }

    if (!userInfo || ![1, 2].includes(Number(userInfo.userType))) {
        localStorage.removeItem('token')
        localStorage.removeItem('userInfo')
        next('/auth/login')
        return
    }

    if (Number(userInfo.userType) === 2) {
        if (to.path.startsWith('/back')) {
            next()
        } else {
            next('/back/dashboard')
        }
        return
    }

    if (to.path.startsWith('/back') || to.path.startsWith('/auth')) {
        next('/')
    } else {
        next()
    }
})

export default router
