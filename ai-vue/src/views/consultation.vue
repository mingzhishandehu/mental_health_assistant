<template>
    <div class="consultation-page">
        <div class="consultation-container">
            <el-button class="mobile-toggle" circle @click="sidebarVisible = !sidebarVisible">
                <el-icon><Menu /></el-icon>
            </el-button>

            <div class="sidebar" :class="{ 'sidebar-visible': sidebarVisible }">
                <div class="ai-assistant-info">
                    <div class="assistant-avatar">
                        <el-image :src="iconUrl" style="width: 28px; height: 28px" alt="解愠 AI助手" />
                    </div>
                    <h3 class="assistant-name">解愠</h3>
                    <div class="online-status">
                        <div class="status-dot"></div>
                        在线服务中
                    </div>
                </div>

                <div class="emotion-garden" :class="{ 'is-negative': gardenEmotion.isNegative }">
                    <div class="garden-header">
                        <div class="garden-title">
                            <el-icon><Sunrise /></el-icon>
                            <span>情绪花园</span>
                        </div>
                    </div>
                    <div class="emotion-info" :class="gardenEmotion.isNegative ? 'is-negative' : 'is-positive'">
                        <div class="emotion-name">{{ gardenEmotion.primaryEmotion }}</div>
                        <div class="emotion-score">{{ hasEmotionData ? gardenEmotion.emotionScore : '—' }}</div>
                    </div>
                    <div class="warm-tips">
                        <div class="emotion-status-text">
                            <span class="status-label">当前状态</span>
                            <span class="status-emotion" :class="gardenEmotion.isNegative ? 'negative' : 'positive'">
                                {{ statusText }}
                            </span>
                        </div>
                        <div class="emotion-intensity">
                            <span v-if="hasEmotionData" class="intensity-dots">
                                <span v-for="dot in 3" :key="dot" class="dot" :class="{'active': getIntensityClass(gardenEmotion.emotionScore) >= dot}"></span>
                            </span>
                            <span class="intensity-text" :class="`risk-level-${gardenEmotion.riskLevel}`">
                                {{ hasEmotionData ? getRiskText(gardenEmotion.riskLevel) : '等待开启' }}
                            </span>
                        </div>
                        <div class="warm-suggestion" v-if="gardenEmotion.suggestion">
                            <div class="suggestion-icon"><el-icon><CollectionTag /></el-icon></div>
                            <div class="suggestion-content">
                                <div class="suggestion-title">给你的小建议</div>
                                <div class="suggestion-text">{{ gardenEmotion.suggestion }}</div>
                            </div>
                        </div>
                        <div class="healing-actions" v-if="gardenEmotion.improvementSuggestions?.length > 0">
                            <div class="actions-title"><el-icon><Star /></el-icon> 治愈小行动</div>
                            <div class="actions-list">
                                <div v-for="action in gardenEmotion.improvementSuggestions" :key="action" class="action-item">
                                    <div class="action-icon"><el-icon><Check /></el-icon></div>
                                    <div class="action-text">{{ action }}</div>
                                </div>
                            </div>
                        </div>
                        <div class="risk-notice" v-if="gardenEmotion.isNegative && gardenEmotion.riskLevel > 1">
                            <div class="notice-icon"><el-icon><Warning /></el-icon></div>
                            <div class="notice-content">
                                <div class="notice-title">温馨提示</div>
                                <div class="notice-text">{{ gardenEmotion.riskDescription }}</div>
                            </div>
                        </div>
                        <div class="crisis-resources" v-if="gardenEmotion.riskLevel >= 2" role="alert">
                            <div class="resources-heading"><el-icon><FirstAidKit /></el-icon><strong>需要立即帮助？</strong></div>
                            <p>如果你或身边的人正处于危险中，请优先联系人工支持：</p>
                            <div class="resource-links">
                                <a href="tel:12356"><span>心理援助热线</span><strong>12356</strong></a>
                                <a href="tel:120"><span>急救中心</span><strong>120</strong></a>
                                <a href="tel:110"><span>紧急报警</span><strong>110</strong></a>
                            </div>
                            <p class="school-resource">12356 以当地开通情况为准。在校学生也可以联系学校心理中心、辅导员或信任的老师。</p>
                        </div>
                    </div>
                </div>

                <div class="session-history">
                    <h4 class="section-title">
                        <span><el-icon><ChatSquare /></el-icon> 会话列表</span>
                        <el-button text type="primary" size="small" @click="createNewFrontendSession">
                            <el-icon><Plus /></el-icon> 新建
                        </el-button>
                    </h4>
                    <div class="session-list" v-loading="sessionLoading">
                        <!-- 加载中不要判定成"暂无"：列表初始是空数组，
                             不等请求回来就会先闪一下空状态 -->
                        <el-empty v-if="!sessionLoading && sessionList.length === 0" description="暂无会话" :image-size="60" />
                        <div v-for="session in sessionList" :key="session.id" @click="handleSessionClick(session)" class="session-item" :class="{ active: currentSession?.sessionId === 'session_' + session.id }">
                            <div class="session-info">
                                <div class="session-title">{{ session.sessionTitle }}</div>
                                <div class="session-meta">
                                    <span class="session-time">最后 {{ formatSessionTime(session.lastMessageTime || session.startedAt) }}</span>
                                </div>
                                <div class="session-preview">{{ session.lastMessageContent || '暂无消息' }}</div>
                                <div class="session-stats">
                                    <span><el-icon><ChatRound /></el-icon>{{ session.messageCount || 0 }}</span>
                                    <span><el-icon><Clock /></el-icon>{{ formatSpan(session.messageCount, session.spanMinutes) }}</span>
                                </div>
                            </div>
                            <div class="session-actions">
                                <el-button text size="small" @click.stop="handleRenameSession(session)">
                                    <el-icon><EditPen /></el-icon>
                                </el-button>
                                <el-button text type="danger" size="small" @click.stop="handleDeleteSession(session.id)">
                                    <el-icon><DeleteFilled /></el-icon>
                                </el-button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="chat-main">
                <div class="chat-header">
                    <div class="header-left">
                        <div class="chat-avatar">
                            <el-image :src="iconUrl1" style="width: 30px; height: 30px" alt="解愠头像" />
                        </div>
                        <div class="chat-info">
                            <h2>解愠</h2>
                            <p>您的贴心 AI 心理健康助手 · 不提供医学诊断</p>
                        </div>
                    </div>
                    <el-button circle @click="createNewFrontendSession" title="新建会话">
                        <el-icon><Plus /></el-icon>
                    </el-button>
                </div>

                <div class="chat-messages" ref="messagesContainer">
                    <div class="message-item ai-message" v-if="messages.length === 0">
                        <div class="message-avatar">
                            <el-image :src="iconUrl" style="width: 18px; height: 18px" alt="AI头像" />
                        </div>
                        <div class="message-content">
                            <div class="message-bubble">
                                <p>{{ currentGreeting }}</p>
                            </div>
                            <div class="message-time">刚刚</div>
                        </div>
                    </div>

                    <div v-for="msg in messages" :key="msg.id" class="message-item" :class="msg.senderType === 1 ? 'user-message' : 'ai-message'">
                        <div class="message-avatar">
                            <el-image v-if="msg.senderType === 1" style="width: 18px; height:18px" :src="iconUrl2" alt="用户头像"></el-image>
                            <el-image v-if="msg.senderType === 2" style="width: 18px; height:18px" :src="iconUrl" alt="AI头像"></el-image>
                        </div>
                        <div class="message-content">
                            <div class="message-bubble">
                                <div v-if="msg.senderType === 2 && isAiTyping && !msg.content" class="typing-indicator">
                                    <div class="typing-dot"></div>
                                    <div class="typing-dot"></div>
                                    <div class="typing-dot"></div>
                                </div>
                                <div v-else-if="msg.isError" class="error-message">
                                    <el-icon><Warning /></el-icon>
                                    <p>{{ msg.content }}</p>
                                </div>
                                <MarkdownRenderer v-else-if="msg.senderType === 2 && !msg.isError" :content="msg.content" :is-ai-message="true" />
                                <p v-else-if="msg.content" v-html="formatMessageContent(msg.content)"></p>
                            </div>
                            <div class="message-time">{{ msg.senderType === 2 && isAiTyping ? (aiStage || '正在输入中...') : formatMsgTime(msg.createdAt) }}</div>
                        </div>
                    </div>
                </div>

                <div class="chat-input">
                    <div class="input-container">
                        <el-input
                            v-model="userMessage"
                            placeholder="请输入您想要分享的内容..."
                            type="textarea"
                            :rows="3"
                            :disabled="isAiTyping"
                            @keydown="handleKeyDown"
                            class="message-input"
                            maxlength="500"
                            show-word-limit
                            clearable />
                        <div class="input-footer">
                            <span>按 Enter 发送，Shift + Enter 换行</span>
                            <span class="medical-disclaimer">AI 仅供情绪支持，不提供医学诊断</span>
                        </div>
                    </div>
                    <el-button :disabled="!userMessage.trim() || userMessage.length > 500 || isAiTyping" type="primary" class="send-btn" :loading="isAiTyping" @click="sendMessage">
                        <el-icon v-if="!isAiTyping"><Promotion /></el-icon>
                    </el-button>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, computed, nextTick, watch } from 'vue'
import { startSession, getSessionList, deleteSession, renameSession, getSessionDetail, getSessionEmotion } from '@/api/frontend'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ChatRound, DeleteFilled, EditPen, Menu, Sunrise, CollectionTag, Star, Check, Warning, Plus, ChatSquare, Promotion, Clock, FirstAidKit } from '@element-plus/icons-vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import { fetchEventSource } from '@microsoft/fetch-event-source'

const iconUrl = new URL('@/assets/images/robot-fill.png', import.meta.url).href
const iconUrl1 = new URL('@/assets/images/like.png', import.meta.url).href
const iconUrl2 = new URL('@/assets/images/users.png', import.meta.url).href

const currentSession = ref(null)
const sessionList = ref([])
const sessionLoading = ref(false)
const messages = ref([])
const userMessage = ref('')
const isAiTyping = ref(false)

/**
 * 当前阶段的**用户可见**文案（来自后端 stage 事件）。
 *
 * ⚠️ 注意这里刻意**没有把风控如实暴露出来** ——
 * 后端确实会先做一次安全筛查，但那是后台机制，不该让用户感觉"我说的话正在被审查"。
 * 所以 screening 阶段对用户显示成中性的"正在准备…"。
 * **可观测不等于把内部状态原样摊给用户看**，这是两回事。
 */
const STAGE_TEXT = {
    screening: '正在准备…',
    retrieving: '正在查找资料…',
    generating: '正在组织回应…',
    tools: '正在查询信息…',
}
const aiStage = ref('')

/** 本次请求的 id。用户报障时报这个，能直接和服务端日志 / chat_trace 对上 */
const currentRequestId = ref('')
/** 最近一次检索结果（命中几条、分数），需要时可在界面上提示"参考了 N 篇资料" */
const ragInfo = ref(null)
/** 最近一次工具调用 */
const toolInfo = ref(null)
const sidebarVisible = ref(false)
const messagesContainer = ref(null)

// 进行中的 SSE 请求与延迟情绪补拉，切页时统一清理
let activeStreamCtrl = null
const emotionTimers = []

const createDefaultEmotion = () => ({
    primaryEmotion: '中性',
    emotionScore: 50,
    isNegative: false,
    riskLevel: 0,
    suggestion: '我们才刚认识，多和我说说话，我才能更懂你呀',
    improvementSuggestions: []
})

/* 新会话打招呼语：5 选 1 随机展示，且与上一次打开时不同 */
const AI_GREETINGS = [
    '您好！我是解愠，您的AI心理健康助手。很高兴陪伴您，今天您感觉怎么样？有什么想分享的吗？',
    '嗨，我是解愠～很开心又见到你。今天想聊点什么？开心的、烦心的，都可以告诉我。',
    '你好呀，我是解愠。这里是很安全的角落，你说的每一句话我都会认真听。今天从哪儿说起呢？',
    '嗨～我是解愠，你的心理陪伴伙伴。无论今天过得顺利还是有点小糟糕，都欢迎和我聊聊。',
    '您好，我是解愠。先深呼吸，放轻松～今天让我陪您待一会儿，说说最近的心情吧。'
]
const currentGreeting = ref(AI_GREETINGS[0])
const pickGreeting = () => {
    const last = Number(localStorage.getItem('lastGreetingIndex') ?? -1)
    let idx
    do {
        idx = Math.floor(Math.random() * AI_GREETINGS.length)
    } while (idx === last && AI_GREETINGS.length > 1)
    localStorage.setItem('lastGreetingIndex', String(idx))
    currentGreeting.value = AI_GREETINGS[idx]
}

/* 时间格式化：
   - 后端返回 "YYYY-MM-DD HH:mm:ss"（北京时间字符串）
   - 本地推送的是 ISO 串（UTC），需转为本地（北京）时间再展示
   当天只显示 HH:mm，跨天显示 M月D日 HH:mm */
const formatMsgTime = (t) => {
    if (!t) return ''
    const isBackendStr = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t)
    const d = isBackendStr ? new Date(t.replace(' ', 'T')) : new Date(t)
    if (isNaN(d.getTime())) return t
    const pad = (n) => String(n).padStart(2, '0')
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
    const now = new Date()
    return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}

const formatSessionTime = (t) => {
    if (!t) return ''
    const isBackendStr = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t)
    const d = isBackendStr ? new Date(t.replace(' ', 'T')) : new Date(t)
    if (isNaN(d.getTime())) return t
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 会话的「跨度」。
 *
 * **它不是"聊了多久"** —— 算的是首条到末条消息的时间差。
 * 用户可能上午说一句、晚上回来说一句，中间十几个小时没在聊，但它全算进去了。
 * 所以措辞必须说"跨度"：写"时长"就是在骗人（271 分钟看着像聊了 4 个半小时）。
 *
 * 另外原本的写法是 `session.durationMinutes || 0` 拼"分钟"，而后端当时压根没这个字段，
 * 于是每条会话都显示"0 分钟"，看着像坏了 —— 所以这里的兜底文案也要说清楚是什么没了。
 */
const formatSpan = (messageCount, spanMinutes) => {
    if (!messageCount) return '暂无对话'

    const minutes = spanMinutes || 0
    if (minutes < 1) return '跨度不到 1 分钟'

    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    if (!hours) return `跨度 ${rest} 分钟`
    if (!rest) return `跨度 ${hours} 小时`
    return `跨度 ${hours} 小时 ${rest} 分`
}

const currentEmotion = ref(createDefaultEmotion())

/* 还没聊过天时的邀请态：情绪花园显示友好的开场白 */
const hasEmotionData = ref(false)
const GREETING_EMOTION = {
    primaryEmotion: '期待相遇',
    emotionScore: 30,
    isNegative: false,
    riskLevel: 0,
    suggestion: '嗨，我是解愠～我还没听过你的心事呢。不用担心从哪说起，聊聊今天的小事就好，我一直在。',
    improvementSuggestions: []
}
const gardenEmotion = computed(() => (hasEmotionData.value ? currentEmotion.value : GREETING_EMOTION))
const statusText = computed(() => {
    if (!hasEmotionData.value) return '等你来聊'
    return currentEmotion.value.isNegative ? '需要关注' : '很不错'
})

const createNewFrontendSession = () => {
    const newSession = {
        sessionId: `temp_${Date.now()}`,
        status: 'TEMP',
        sessionTitle: '新对话'
    }
    currentSession.value = newSession
    messages.value = []
    userMessage.value = ''
    isAiTyping.value = false
    currentEmotion.value = createDefaultEmotion()
    hasEmotionData.value = false
    sidebarVisible.value = false
    pickGreeting()
}

const scrollToBottom = async () => {
    await nextTick()
    if (messagesContainer.value) {
        messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
    }
}

watch(messages, scrollToBottom, { deep: true })

const loadSessionEmotion = (sessionId) => {
    const id = sessionId.toString().startsWith('session_') ? sessionId : `session_${sessionId}`
    getSessionEmotion(id).then(res => {
        currentEmotion.value = res
    }).catch(() => { /* 拦截器已提示，情绪数据保持原值 */ })
}

/* 回复完成后刷新情绪：后端分析为异步执行，立即拉取可能仍是旧值，稍后多次补拉确保拿到最新分析。
   回调先确认当前会话没被切走，避免把旧会话的情绪写进情绪花园 */
const refreshEmotionAfterReply = (sessionId) => {
    hasEmotionData.value = true
    const expected = String(sessionId).startsWith('session_') ? sessionId : `session_${sessionId}`
    const safeLoad = () => {
        if (currentSession.value?.sessionId !== expected) return
        loadSessionEmotion(sessionId)
    }
    safeLoad()
    emotionTimers.push(setTimeout(safeLoad, 2500), setTimeout(safeLoad, 6000), setTimeout(safeLoad, 10000))
}

const getIntensityClass = (score) => {
    if (score >= 61) return 3
    if (score >= 31) return 2
    return 1
}

const getRiskText = (level) => {
    const map = { 0: '正常', 1: '关注', 2: '预警', 3: '危机' }
    return map[level] || '正常'
}

const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        sendMessage()
    }
}

const sendMessage = () => {
    if (!userMessage.value.trim()) return
    if (isAiTyping.value) {
        ElMessage.error('AI助手正在输入中，请稍后')
        return
    }

    const message = userMessage.value.trim()
    userMessage.value = ''

    if (!currentSession.value || currentSession.value.status === 'TEMP') {
        startNewSession(message)
    } else {
        messages.value.push({
            id: Date.now(),
            senderType: 1,
            content: message,
            createdAt: new Date().toISOString()
        })
        startAIResponse(currentSession.value.sessionId, message)
    }
}

const startNewSession = (message) => {
    const sessionParams = { initialMessage: message }
    if (currentSession.value?.sessionTitle === '新对话') {
        sessionParams.sessionTitle = `解愠 - ${new Date().toLocaleString()}`
    } else {
        sessionParams.sessionTitle = currentSession.value?.sessionTitle
    }

    startSession(sessionParams).then(res => {
        const sessionData = {
            sessionId: res.sessionId,
            status: res.status,
            sessionTitle: sessionParams.sessionTitle
        }
        if (currentSession.value && currentSession.value.status === 'TEMP') {
            Object.assign(currentSession.value, sessionData)
        } else {
            currentSession.value = sessionData
        }
        getSessionPage()

        // 把当前问候语固定进消息列表，避免发送第一条消息后问候语消失
        if (currentGreeting.value) {
            messages.value.push({
                id: `greeting_${Date.now()}`,
                senderType: 2,
                content: currentGreeting.value,
                createdAt: new Date().toISOString()
            })
        }

        messages.value.push({
            id: Date.now(),
            senderType: 1,
            content: message,
            createdAt: new Date().toISOString()
        })

        startAIResponse(currentSession.value.sessionId, message)
    }).catch(() => { /* 创建会话失败已由拦截器提示，保留输入内容让用户重试 */ })
}

const startAIResponse = (sessionId, userMessage) => {
    if (isAiTyping.value) {
        ElMessage.error('AI助手正在输入中，请稍后')
        return
    }

    isAiTyping.value = true

    const aiMessage = {
        id: `ai_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        senderType: 2,
        content: '',
        createdAt: new Date().toISOString()
    }
    messages.value.push(aiMessage)

    const ctrl = new AbortController()
    activeStreamCtrl = ctrl
    fetchEventSource('/api/psychological-chat/stream', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${localStorage.getItem('token')}`,
            'Accept': 'text/event-stream'
        },
        body: JSON.stringify({ sessionId, userMessage }),
        signal: ctrl.signal,
        // 切换浏览器标签页时保持连接。不设此项库会在可见性变化时中断并重发请求，导致消息重复
        openWhenHidden: true,
        onopen: (response) => {
            const contentType = (response.headers.get('Content-Type') || '').toLowerCase()
            if (response.ok && contentType.startsWith('text/event-stream')) return
            if (response.status === 401) {
                localStorage.removeItem('token')
                localStorage.removeItem('userInfo')
                if (!window.location.pathname.includes('/auth/login')) {
                    window.location.href = '/auth/login'
                }
                throw new Error('登录已过期，请重新登录')
            }
            // 必须抛出：不抛的话库会把 JSON 错误响应当流解析，静默结束后输入框一直锁着
            throw new Error('服务器返回非流式数据')
        },
        onmessage: (event) => {
            const raw = event.data.trim()
            if (!raw) return
            const eventName = event.event
            const lastAiMessage = messages.value[messages.value.length - 1]

            if (eventName === 'done') {
                isAiTyping.value = false
                aiStage.value = ''
                activeStreamCtrl = null
                ctrl.abort()
                refreshEmotionAfterReply(currentSession.value.sessionId)
                return
            }

            try {
                const payload = JSON.parse(raw)

                // ↓ 结构化事件（后端新增）。都不影响正文，只是"让过程可见"。
                switch (eventName) {
                    case 'start':
                        // 记下 requestId：出问题时把它报给后端，能直接对上服务端日志
                        currentRequestId.value = payload.requestId || ''
                        return
                    case 'stage':
                        aiStage.value = STAGE_TEXT[payload.stage] || ''
                        return
                    case 'rag':
                        ragInfo.value = payload
                        return
                    case 'tool':
                        toolInfo.value = payload
                        return
                    case 'risk':
                        return
                    case 'error':
                        // 结构化错误：不用再"先 parse 再判 code 是不是 200"
                        handleError(payload.message || 'AI回复失败')
                        return
                }

                if (eventName && eventName !== 'message' && payload.type && payload.code == null) return

                // ↓ 正文（原有逻辑，保持不变）
                const ok = String(payload.code) === '200'
                if (ok && payload.data?.content) {
                    lastAiMessage.content += payload.data.content
                } else if (!ok) {
                    handleError(payload.msg || payload.message || 'AI回复失败')
                }
            } catch (err) {
                handleError('AI回复解析失败')
            }
        },
        onerror: (err) => {
            handleError(err || 'AI回复失败')
            // 抛出错误以阻止 fetchEventSource 自动重试，避免同一条消息被重复发送
            throw err instanceof Error ? err : new Error(String(err))
        }
    }).catch(() => {
        // onerror 抛出后整个 promise 必然 reject；错误已在 handleError 处理，这里只兜底避免未捕获拒绝
    })
}

const handleError = (error) => {
    const aiMessage = messages.value[messages.value.length - 1]
    if (aiMessage) {
        aiMessage.content = 'AI回复失败，请重试'
        aiMessage.isError = true
    }
    isAiTyping.value = false
    ElMessage.error('AI回复失败，请重试')
}

const getSessionPage = () => {
    sessionLoading.value = true
    getSessionList({ pageNum: 1, pageSize: 10 }).then(res => {
        sessionList.value = res.records || []
    }).catch(() => { /* 拦截器已提示 */ }).finally(() => {
        sessionLoading.value = false
    })
}

const handleSessionClick = (session) => {
    getSessionDetail(session.id).then(res => {
        messages.value = res || []
        hasEmotionData.value = messages.value.length > 0
    }).catch(() => { /* 拦截器已提示 */ })
    loadSessionEmotion(session.id)
    currentSession.value = {
        sessionId: 'session_' + session.id,
        status: 'ACTIVE',
        sessionTitle: session.sessionTitle
    }
    sidebarVisible.value = false
}

/**
 * 重命名会话。
 *
 * 默认标题是「解愠 - 创建时间」，那只是个占位符 ——
 * 聊完之后用户多半想改成"考研焦虑"这种自己一眼能认出来的名字。
 */
const handleRenameSession = (session) => {
    ElMessageBox.prompt('给这个会话起个名字', '重命名', {
        inputValue: session.sessionTitle || '',
        inputPlaceholder: '不超过 50 个字',
        confirmButtonText: '保存',
        cancelButtonText: '取消',
        inputValidator: (value) => {
            const text = (value || '').trim()
            if (!text) return '名字不能为空'
            if (text.length > 50) return '最多 50 个字'
            return true
        },
    })
        .then(({ value }) => renameSession(session.id, value.trim()))
        .then(() => {
            ElMessage.success('已重命名')
            getSessionPage()
        })
        .catch((action) => {
            // 用户取消时 reject 出来的是 'cancel' / 'close'；
            // 其它情况才是真的出错（比如长度超限被后端打回），要告诉用户
            if (action !== 'cancel' && action !== 'close') {
                ElMessage.error('重命名失败，请稍后再试')
            }
        })
}

const handleDeleteSession = async (sessionId) => {
    try {
        await ElMessageBox.confirm('删除后，这个会话及其消息将无法恢复。确定删除吗？', '删除会话', {
            type: 'warning',
            confirmButtonText: '删除',
            cancelButtonText: '取消',
        })
        await deleteSession(sessionId)
        ElMessage.success('删除成功')
        getSessionPage()
        createNewFrontendSession()
    } catch {
        // 取消/关闭不提示；接口失败已由请求拦截器统一报错
    }
}

const escapeHtml = (value) => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const formatMessageContent = (content) => {
    // 用户消息经 v-html 渲染，必须先整体转义再换行，否则自身输入的 HTML 会被执行
    return escapeHtml(content).replace(/\n/g, '<br>')
}

onMounted(() => {
    getSessionPage()
    createNewFrontendSession()
})

onBeforeUnmount(() => {
    activeStreamCtrl?.abort()
    activeStreamCtrl = null
    emotionTimers.forEach(clearTimeout)
    emotionTimers.length = 0
})
</script>

<style scoped lang="scss">
.consultation-page {
    /* 页面占满导航栏以下的剩余空间（配合全局 :has 规则隐藏页脚）：
       左侧与右侧各自独立滚动，页面本身不滚动 */
    height: 100%;
    display: flex;
    overflow: hidden;
    background: var(--color-bg);
    font-family: var(--font-family);
    color: var(--color-text-primary);
}

.consultation-container {
    margin: 0 auto;
    max-width: 1320px;
    width: 100%;
    display: flex;
    gap: var(--space-6);
    padding: var(--space-6);
    position: relative;
    flex: 1;
    min-height: 0;

    .mobile-toggle {
        display: none;
        position: fixed;
        bottom: var(--space-6);
        right: var(--space-6);
        z-index: 100;
        width: 48px;
        height: 48px;
        box-shadow: var(--shadow-card);
    }

    .sidebar {
        width: 340px;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        gap: var(--space-5);
        transition: transform var(--duration-slow) var(--ease-out);
        /* 左栏独立滚动：情绪花园 + 会话列表作为整体上下滚 */
        height: 100%;
        overflow-y: auto;
        padding-right: var(--space-1);

        .ai-assistant-info {
            background: var(--color-surface);
            border-radius: var(--radius-lg);
            padding: var(--space-5);
            border: 1px solid var(--color-border-light);
            flex-shrink: 0;
            text-align: center;

            .assistant-avatar {
                width: 64px;
                height: 64px;
                background: var(--color-primary);
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                margin: 0 auto var(--space-4);
            }

            .assistant-name {
                font-size: var(--text-xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                margin: 0 0 var(--space-2);
                letter-spacing: 2px;
            }

            .online-status {
                display: inline-flex;
                align-items: center;
                color: var(--color-success-text);
                font-size: var(--text-xs);
                font-weight: var(--font-weight-semibold);

                .status-dot {
                    width: 8px;
                    height: 8px;
                    background: var(--color-success);
                    border-radius: 50%;
                    margin-right: var(--space-2);
                }
            }
        }

        .emotion-garden {
            background: var(--color-surface);
            border-radius: var(--radius-lg);
            padding: var(--space-5);
            border: 1px solid var(--color-border-light);
            position: relative;
            flex-shrink: 0;

            &.is-negative {
                border-color: var(--tint-accent-strong);
            }

            .garden-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: var(--space-4);

                .garden-title {
                    display: flex;
                    align-items: center;
                    gap: var(--space-2);
                    font-size: 15px;
                    font-weight: var(--font-weight-semibold);
                    color: var(--color-text-primary);

                    .el-icon {
                        color: var(--color-primary);
                    }
                }
            }

            /* 情绪圆盘：正面鼠尾草 / 负面珊瑚，实色 */
            .emotion-info {
                margin: 0 auto;
                width: 92px;
                height: 92px;
                border-radius: 50%;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                border: 3px solid var(--color-surface);
                color: var(--color-text-inverse);

                &.is-positive { background: var(--color-primary); }
                &.is-negative { background: var(--color-accent); }

                .emotion-name {
                    font-size: 15px;
                    font-weight: var(--font-weight-semibold);
                    line-height: 1;
                    margin-bottom: 2px;
                }

                .emotion-score {
                    font-size: var(--text-sm);
                    font-weight: var(--font-weight-medium);
                    opacity: 0.9;
                }
            }

            .warm-tips {
                text-align: center;
                margin-top: var(--space-4);

                .emotion-status-text {
                    margin-bottom: var(--space-4);

                    .status-label {
                        font-size: var(--text-sm);
                        color: var(--color-text-muted);
                        margin-right: var(--space-2);
                    }

                    .status-emotion {
                        font-size: var(--text-sm);
                        font-weight: var(--font-weight-semibold);
                        padding: var(--space-1) var(--space-3);
                        border-radius: var(--radius-xs);
                        display: inline-block;

                        &.positive {
                            color: var(--color-success-text);
                            background: var(--tint-primary);
                        }

                        &.negative {
                            color: var(--color-danger-text);
                            background: var(--tint-danger);
                        }
                    }
                }

                .emotion-intensity {
                    margin-bottom: var(--space-4);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: var(--space-2);

                    .intensity-dots {
                        display: flex;
                        gap: var(--space-2);

                        .dot {
                            width: 8px;
                            height: 8px;
                            border-radius: 50%;
                            background: var(--color-border);
                            transition: background-color var(--duration-base) var(--ease-out);

                            &.active {
                                background: var(--color-sand);
                            }
                        }
                    }

                    .intensity-text {
                        font-size: var(--text-xs);
                        color: var(--color-text-muted);
                        font-weight: var(--font-weight-semibold);

                        &.risk-level-2 { color: var(--color-warning-text); }
                        &.risk-level-3 { color: var(--color-danger-text); }
                    }
                }

                .warm-suggestion,
                .healing-actions,
                .risk-notice {
                    background: var(--color-surface-alt);
                    border-radius: var(--radius-md);
                    padding: var(--space-4);
                    margin-bottom: var(--space-3);
                    border: 1px solid var(--color-border-light);
                    text-align: left;
                }

                .warm-suggestion {
                    display: flex;
                    align-items: flex-start;
                    gap: var(--space-3);

                    .suggestion-icon {
                        color: var(--color-primary);
                        font-size: 18px;
                        flex-shrink: 0;
                        margin-top: 2px;
                    }

                    .suggestion-content {
                        flex: 1;

                        .suggestion-title {
                            font-size: var(--text-sm);
                            font-weight: var(--font-weight-semibold);
                            color: var(--color-text-primary);
                            margin-bottom: var(--space-1);
                        }

                        .suggestion-text {
                            font-size: var(--text-xs);
                            color: var(--color-text-secondary);
                            line-height: 1.6;
                        }
                    }
                }

                .healing-actions {
                    .actions-title {
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        gap: var(--space-2);
                        font-size: var(--text-sm);
                        font-weight: var(--font-weight-semibold);
                        color: var(--color-text-primary);
                        margin-bottom: var(--space-3);

                        .el-icon { color: var(--color-sand); }
                    }

                    .actions-list {
                        display: flex;
                        flex-direction: column;
                        gap: var(--space-2);

                        .action-item {
                            background: var(--color-surface);
                            border-radius: var(--radius-sm);
                            padding: var(--space-2) var(--space-3);
                            display: flex;
                            align-items: center;
                            gap: var(--space-2);
                            border: 1px solid var(--color-border-light);

                            .action-icon {
                                color: var(--color-primary);
                                font-size: var(--text-xs);
                                flex-shrink: 0;
                            }

                            .action-text {
                                font-size: var(--text-xs);
                                color: var(--color-text-secondary);
                                line-height: 1.4;
                                flex: 1;
                            }
                        }
                    }
                }

                .risk-notice {
                    display: flex;
                    align-items: flex-start;
                    gap: var(--space-3);
                    background: var(--tint-warning);
                    border-color: var(--tint-accent-strong);

                    .notice-icon {
                        color: var(--color-danger);
                        font-size: 18px;
                        flex-shrink: 0;
                        margin-top: 2px;
                    }

                    .notice-content {
                        flex: 1;

                        .notice-title {
                            font-size: var(--text-sm);
                            font-weight: var(--font-weight-semibold);
                            color: var(--color-danger-text);
                            margin-bottom: var(--space-1);
                        }

                        .notice-text {
                            font-size: var(--text-xs);
                            color: var(--color-text-secondary);
                            line-height: 1.6;
                        }
                    }
                }

                .crisis-resources {
                    margin-top: var(--space-3);
                    padding: var(--space-4);
                    border-radius: var(--radius-md);
                    background: var(--tint-danger);
                    border: 1px solid var(--tint-accent-strong);
                    color: var(--color-text-secondary);

                    .resources-heading {
                        display: flex;
                        align-items: center;
                        gap: var(--space-2);
                        color: var(--color-danger-text);
                        font-size: var(--text-sm);

                        .el-icon {
                            font-size: 17px;
                        }
                    }

                    p {
                        margin: var(--space-2) 0;
                        font-size: var(--text-xs);
                        line-height: 1.6;
                    }

                    .resource-links {
                        display: grid;
                        grid-template-columns: repeat(3, 1fr);
                        gap: var(--space-2);

                        a {
                            display: flex;
                            flex-direction: column;
                            align-items: center;
                            gap: 2px;
                            padding: var(--space-2);
                            border-radius: var(--radius-sm);
                            color: var(--color-danger-text);
                            background: var(--color-surface);
                            text-decoration: none;
                            border: 1px solid var(--tint-accent-strong);

                            &:hover {
                                background: var(--color-surface-alt);
                            }

                            span {
                                font-size: 10px;
                                color: var(--color-text-muted);
                            }

                            strong {
                                font-size: var(--text-md);
                            }
                        }
                    }

                    .school-resource {
                        margin-bottom: 0;
                        color: var(--color-text-muted);
                    }
                }
            }
        }

        .session-history {
            background: var(--color-surface);
            border-radius: var(--radius-lg);
            padding: var(--space-5);
            border: 1px solid var(--color-border-light);
            /* 以内容为基准：会话少时撑满侧栏剩余空间，会话多时随内容变长（侧栏滚动） */
            flex: 1 0 auto;
            display: flex;
            flex-direction: column;
            min-height: 200px;

            .section-title {
                font-size: 15px;
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                margin: 0 0 var(--space-4);
                display: flex;
                align-items: center;
                justify-content: space-between;

                span {
                    display: flex;
                    align-items: center;
                    gap: var(--space-2);

                    .el-icon { color: var(--color-primary); }
                }
            }

            .session-list {
                /* 会话列表以内容为基准自然变长，由整个侧栏统一滚动 */
                flex: 1 0 auto;
                padding-right: var(--space-1);

                .session-item {
                    display: flex;
                    align-items: flex-start;
                    gap: 10px;
                    padding: var(--space-4);
                    margin-bottom: 10px;
                    border-radius: var(--radius-md);
                    cursor: pointer;
                    transition: background-color var(--duration-base) var(--ease-out),
                                border-color var(--duration-base) var(--ease-out);
                    border: 1px solid transparent;
                    background: var(--color-surface-alt);

                    &:hover {
                        background: var(--tint-primary);
                        border-color: var(--tint-primary-strong);
                    }

                    &.active {
                        background: var(--tint-primary);
                        border-color: var(--color-primary);
                    }

                    .session-info {
                        flex: 1;
                        min-width: 0;

                        .session-title {
                            font-weight: var(--font-weight-medium);
                            font-size: var(--text-sm);
                            color: var(--color-text-primary);
                            margin-bottom: var(--space-1);
                            white-space: nowrap;
                            overflow: hidden;
                            text-overflow: ellipsis;
                        }

                        .session-meta {
                            margin-bottom: var(--space-1);

                            .session-time {
                                font-size: var(--text-xs);
                                color: var(--color-text-muted);
                            }
                        }

                        .session-preview {
                            font-size: var(--text-xs);
                            color: var(--color-text-muted);
                            margin-bottom: var(--space-2);
                            white-space: nowrap;
                            overflow: hidden;
                            text-overflow: ellipsis;
                        }

                        .session-stats {
                            display: flex;
                            align-items: center;
                            gap: var(--space-4);

                            span {
                                font-size: var(--text-xs);
                                color: var(--color-text-muted);
                                display: flex;
                                align-items: center;
                                gap: var(--space-1);
                            }
                        }
                    }

                    .session-actions {
                        flex-shrink: 0;
                        opacity: 0;
                        transition: opacity var(--duration-fast) var(--ease-out);
                    }

                    &:hover .session-actions {
                        opacity: 1;
                    }
                }
            }
        }
    }

    .chat-main {
        background: var(--color-surface);
        border-radius: var(--radius-xl);
        border: 1px solid var(--color-border-light);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        flex: 1;
        min-width: 0;

        .chat-header {
            background: var(--color-surface);
            border-bottom: 1px solid var(--color-border-light);
            padding: var(--space-5) var(--space-6);
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-shrink: 0;

            .header-left {
                display: flex;
                align-items: center;

                .chat-avatar {
                    width: 44px;
                    height: 44px;
                    background: var(--tint-primary);
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    margin-right: var(--space-4);
                }

                .chat-info {
                    h2 {
                        font-size: var(--text-lg);
                        font-weight: var(--font-weight-semibold);
                        color: var(--color-text-primary);
                        margin-bottom: 2px;
                        letter-spacing: 1px;
                    }

                    p {
                        font-size: var(--text-sm);
                        color: var(--color-text-muted);
                    }
                }
            }
        }

        .chat-messages {
            flex: 1;
            overflow-y: auto;
            padding: var(--space-6);
            display: flex;
            flex-direction: column;
            gap: var(--space-4);
            background: var(--color-surface-alt);
            min-height: 0;

            .message-item {
                display: flex;
                align-items: flex-start;
                gap: var(--space-3);

                .message-avatar {
                    width: 32px;
                    height: 32px;
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    flex-shrink: 0;
                    overflow: hidden;
                    background: var(--tint-primary);
                }

                &.user-message {
                    flex-direction: row-reverse;

                    .message-avatar {
                        background: var(--color-surface);
                        border: 1px solid var(--color-border-light);
                    }

                    .message-content {
                        align-items: flex-end;

                        .message-bubble {
                            background: var(--color-primary);
                            color: var(--color-text-inverse);
                            border-bottom-right-radius: var(--radius-xs);
                        }
                    }
                }

                .message-content {
                    max-width: 75%;
                    display: flex;
                    flex-direction: column;
                    align-items: flex-start;

                    .message-bubble {
                        background: var(--color-surface);
                        border-radius: var(--radius-lg);
                        padding: var(--space-4) var(--space-4);
                        position: relative;
                        border: 1px solid var(--color-border-light);
                        box-shadow: var(--shadow-soft);

                        p {
                            line-height: 1.8;
                            color: inherit;
                            font-size: var(--text-md);
                            margin: 0;
                        }

                        .typing-indicator {
                            display: flex;
                            gap: var(--space-2);
                            padding: var(--space-2) 0;

                            .typing-dot {
                                width: 7px;
                                height: 7px;
                                background: var(--color-text-muted);
                                border-radius: 50%;
                                animation: typing 1.5s ease-in-out infinite;

                                &:nth-child(2) { animation-delay: 0.2s; }
                                &:nth-child(3) { animation-delay: 0.4s; }
                            }
                        }

                        .error-message {
                            background: var(--tint-danger);
                            border: 1px solid var(--tint-accent-strong);
                            border-radius: var(--radius-sm);
                            padding: var(--space-3);
                            color: var(--color-danger-text);
                            font-weight: var(--font-weight-medium);
                            display: flex;
                            align-items: center;
                            gap: var(--space-2);
                        }
                    }

                    .message-time {
                        font-size: var(--text-xs);
                        color: var(--color-text-muted);
                        margin-top: var(--space-2);
                    }
                }
            }
        }

        .chat-input {
            border-top: 1px solid var(--color-border-light);
            padding: var(--space-4) var(--space-6);
            display: flex;
            gap: var(--space-3);
            align-items: flex-end;
            background: var(--color-surface);
            flex-shrink: 0;

            .input-container {
                flex: 1;
            }

            .input-footer {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: var(--space-3);
                flex-wrap: wrap;
                font-size: var(--text-xs);
                color: var(--color-text-muted);
                margin-top: var(--space-2);

                .medical-disclaimer {
                    color: var(--color-danger-text);
                    text-align: right;
                }
            }

            .send-btn {
                height: 50px;
                width: 50px;
                border-radius: var(--radius-md);

                &:disabled {
                    opacity: 0.5;
                }

                .el-icon {
                    color: var(--color-text-inverse);
                    font-size: 18px;
                }
            }
        }
    }
}

/* “正在输入”状态指示（非装饰动效） */
@keyframes typing {
    0%, 60%, 100% { transform: translateY(0); }
    30% { transform: translateY(-4px); }
}

@media (max-width: 1024px) {
    .consultation-container {
        flex-direction: column;

        .mobile-toggle {
            display: flex;
        }

        .sidebar {
            position: fixed;
            top: 0;
            left: 0;
            bottom: 0;
            z-index: 90;
            width: 320px;
            background: var(--color-bg);
            padding: var(--space-5);
            box-shadow: var(--shadow-pop);
            transform: translateX(-110%);
            overflow-y: auto;

            &.sidebar-visible {
                transform: translateX(0);
            }
        }

        .chat-main {
            width: 100%;
        }
    }
}

@media (max-width: 640px) {
    .consultation-container {
        padding: var(--space-4);
        gap: var(--space-4);

        .chat-main {
            .chat-header {
                padding: var(--space-4);

                .chat-info p {
                    display: none;
                }
            }

            .chat-messages {
                padding: var(--space-4);

                .message-item .message-content {
                    max-width: 85%;
                }
            }

            .chat-input {
                padding: var(--space-4);

                .send-btn {
                    width: 44px;
                    height: 44px;
                }
            }
        }
    }
}
</style>
