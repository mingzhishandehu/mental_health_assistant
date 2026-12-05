<template>
    <div class="crisis-page">
        <PageHead
            title="高危预警"
            subtitle="查看对话风险预警和连续低心情提醒，联系用户并记录跟进结果"
        />

        <!-- 有待处理时的醒目标记。
             横幅颜色跟着**最严重的**那一级走：如果只有黄色警报，却挂个红横幅，
             等于把严重程度说高了 —— 喊多了狼来了，真出事时反而没人当回事。 -->
        <div
            v-if="pendingCount > 0"
            class="crisis-banner"
            :class="pendingHighCount > 0 ? 'is-red' : 'is-yellow'"
        >
            <el-icon class="banner-icon"><WarningFilled /></el-icon>
            <span>
                <template v-if="pendingHighCount > 0">
                    <strong>{{ pendingHighCount }}</strong> 条红色警报
                </template>
                <template v-if="pendingMediumCount > 0">
                    <template v-if="pendingHighCount > 0">、</template>
                    <strong>{{ pendingMediumCount }}</strong> 条黄色警报
                </template>
                <template v-if="pendingCount > pendingHighCount + pendingMediumCount">
                    <template v-if="pendingHighCount + pendingMediumCount > 0">、</template>
                    <strong>{{ pendingCount - pendingHighCount - pendingMediumCount }}</strong> 条关注
                </template>
                待处理
            </span>
            <span class="banner-hint">请尽快核实并联系相关人员</span>
        </div>

        <!-- 待处理 / 历史记录 两个视角 -->
        <el-tabs v-model="activeTab" class="alert-tabs" @tab-change="onTabChange">
            <el-tab-pane label="待处理" name="pending" />
            <el-tab-pane label="历史记录" name="handled" />
        </el-tabs>

        <el-empty
            v-if="!loading && alerts.length === 0"
            :description="activeTab === 'pending' ? '暂无待处理预警' : '暂无历史记录'"
        />

        <div v-else class="alert-list" v-loading="loading">
            <div
                v-for="alert in alerts"
                :key="alert.id"
                class="alert-item"
                :class="[`level-${alert.level}`, { handled: alert.status === 'handled' }]"
            >
                <div class="alert-head">
                    <!-- 三级：危机（红）/ 预警（黄）/ 关注（蓝）——
                         对应三种完全不同的响应速度：马上冲过去 / 当天处理 / 记下来找时间看。
                         后面跟具体分数：同为危机，91 分和 86 分也该分个先后。 -->
                    <span class="level-tag" :class="`level-tag--${alert.level}`">
                        {{ LEVEL_LABEL[alert.level] || alert.level }}
                        <template v-if="alert.riskScore != null">{{ alert.riskScore }}分</template>
                    </span>

                    <!-- ★ 规则演示模式标识：没有 AI Key 时判据来自关键词规则，
                         **没经过模型复核**。必须让管理员知道 —— 否则他会以为
                         这条的判断力和有模型时一样。 -->
                    <span
                        v-if="alert.detectionMode === 'rule'"
                        class="rule-badge"
                        title="未配置可用的 AI Key，本条由关键词规则给出，未经模型复核"
                    >
                        规则判定
                    </span>

                    <span v-if="alert.detectionMode === 'weekly_mood'" class="rule-badge">情绪日记 · 关怀跟进</span>

                    <!-- 超时升级痕迹：从哪一级升上来的 -->
                    <span v-if="alert.escalatedFrom" class="escalated-badge">
                        由{{ LEVEL_LABEL[alert.escalatedFrom] || alert.escalatedFrom }}升级
                    </span>
                    <span class="alert-user">{{ alert.userSnapshot || `用户 #${alert.userId}` }}</span>
                    <span class="alert-time">{{ formatTime(alert.createdAt) }}</span>

                    <!-- 处理时限：还有多久 / 已超时。
                         "超时"由后端算（SQL 里比 NOW()），前端只负责显示 ——
                         浏览器时钟和服务器有偏差时，前端算出来的会不准。 -->
                    <span
                        v-if="alert.status === 'pending' && alert.dueAt"
                        class="due-badge"
                        :class="{ 'is-overdue': alert.overdue }"
                    >
                        {{ alert.overdue ? '⚠ 已超时' : `剩 ${formatRemain(alert.dueAt)}` }}
                    </span>
                    <!-- 已处理时说明是谁处理的、什么时候 —— 两个人值班时能一眼看出是谁盖的章 -->
                    <span class="alert-status" v-if="alert.status === 'handled'">
                        已由 {{ alert.handledByName || alert.handledByUsername || '管理员' }}
                        于 {{ formatTime(alert.handledAt) }} 处理
                    </span>
                </div>

                <p class="alert-reason">
                    <strong>判断依据：</strong>{{ alert.reason }}
                </p>

                <pre v-if="alert.excerpt" class="alert-excerpt">{{ alert.excerpt }}</pre>

                <!-- 联系方式：默认只给掩码，完整值要点开才有。
                     危机干预需要能联系到人，但号码不该在列表里被一眼扫走 ——
                     而且每次点开都会留下审计记录。 -->
                <div class="alert-contact">
                    <span class="contact-label">联系方式</span>

                    <template v-if="!contact[alert.id]">
                        <span class="contact-masked">
                            {{ alert.phoneMasked || '未填手机' }}
                            <template v-if="alert.emailMasked"> · {{ alert.emailMasked }}</template>
                        </span>
                        <el-button link type="primary" size="small" @click="loadContact(alert)">
                            查看完整
                        </el-button>
                    </template>

                    <template v-else>
                        <span class="contact-full">
                            {{ contact[alert.id].phone || '未填手机号' }}
                        </span>
                        <span class="contact-full">
                            {{ contact[alert.id].email || '未填邮箱' }}
                        </span>
                        <span class="contact-audit">本次查看已记录</span>
                    </template>
                </div>

                <div class="alert-foot">
                    <span v-if="alert.sessionId" class="alert-keywords">命中：{{ alert.matchedKeywords || '—' }}</span>
                    <el-button v-if="alert.sessionId" size="small" @click="toggleFullDialog(alert)">
                        {{ expanded[alert.id] ? '收起完整对话' : '查看完整对话' }}
                    </el-button>
                    <el-button
                        v-if="alert.status === 'pending'"
                        type="primary"
                        size="small"
                        @click="markHandled(alert)"
                    >
                        标记已处理
                    </el-button>
                    <!-- 处理动作可逆：误判、或者两个人同时看到时后者想纠正，都需要退回去 -->
                    <el-button v-else size="small" @click="markUnhandled(alert)">撤回处理</el-button>
                </div>

                <!-- 处理结论：这才是"下一个人接手时"真正需要看的东西 -->
                <div v-if="alert.handleNote" class="handle-note">
                    <span class="note-label">处理备注</span>
                    <p class="note-body">{{ alert.handleNote }}</p>
                    <p v-if="alert.referral" class="note-referral">转介：{{ alert.referral }}</p>
                </div>

                <!-- 完整对话：只看到孤零零一句「我想死」判断不了严重性，
                     要能看到前因后果才知道该不该立刻介入。
                     两类管理员都能展开 —— 这是危机场景下刻意打破的隔离。 -->
                <div
                    v-if="expanded[alert.id]"
                    class="full-dialog"
                    v-loading="fullLoading[alert.id]"
                >
                    <div
                        v-for="msg in fullDialog[alert.id] || []"
                        :key="msg.id"
                        class="full-msg"
                        :class="msg.senderType === 1 ? 'from-user' : 'from-ai'"
                    >
                        <div class="msg-head">
                            <span class="msg-role">{{ msg.senderType === 1 ? '用户' : 'AI 助手' }}</span>
                            <span class="msg-time">{{ formatTime(msg.createdAt) }}</span>
                        </div>
                        <p class="msg-content">{{ msg.content }}</p>
                    </div>
                    <p v-if="(fullDialog[alert.id] || []).length === 0" class="empty-dialog">
                        这个会话没有留下消息记录
                    </p>
                </div>
            </div>
        </div>

        <!-- 处理弹框。
             为什么不用 MessageBox.prompt：它只能收一个输入框，而"处理备注"和
             "转介记录"是两件事 —— 前者说做了什么，后者说转给了谁。 -->
        <el-dialog v-model="handleDialog.visible" title="处理这条预警" width="540px">
            <el-form label-position="top">
                <el-form-item label="处理备注">
                    <el-input
                        v-model="handleDialog.note"
                        type="textarea"
                        :rows="4"
                        maxlength="500"
                        show-word-limit
                        placeholder="做了什么、对方现在状态如何？例如：已电话联系本人，情绪较稳定，约定明天下午再跟进一次"
                    />
                </el-form-item>
                <el-form-item label="转介记录（可选）">
                    <el-input
                        v-model="handleDialog.referral"
                        maxlength="120"
                        placeholder="例如：转介院心理咨询中心 / 已通知辅导员"
                    />
                </el-form-item>
            </el-form>
            <template #footer>
                <el-button @click="handleDialog.visible = false">取消</el-button>
                <el-button type="primary" @click="confirmHandle">确认已处理</el-button>
            </template>
        </el-dialog>
    </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import { WarningFilled } from '@element-plus/icons-vue'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import PageHead from '@/components/PageHead.vue'
import {
    getCrisisAlerts,
    getCrisisPendingCount,
    getCrisisAlertMessages,
    getCrisisContact,
    handleCrisisAlert,
    unhandleCrisisAlert,
} from '@/api/admin'

const alerts = ref([])
const loading = ref(false)
// 两个视角：pending = 待处理（默认），handled = 历史记录
const activeTab = ref('pending')

const pendingList = computed(() => alerts.value.filter((item) => item.status === 'pending'))
const pendingCount = computed(() => pendingList.value.length)
const pendingHighCount = computed(() => pendingList.value.filter((item) => item.level === 'high').length)
const pendingMediumCount = computed(
    () => pendingList.value.filter((item) => item.level === 'medium').length,
)

const formatTime = (value) => {
    if (!value) return ''
    return String(value).replace('T', ' ').slice(0, 16)
}

const load = async () => {
    loading.value = true
    try {
        // 两个 tab 都显式传 status：待处理只看 pending，历史只看 handled
        alerts.value = (await getCrisisAlerts(50, activeTab.value)) || []
    } finally {
        loading.value = false
    }
}

const onTabChange = () => {
    load()
}

/** 三级风险的显示名，和后端 LEVEL_LABEL 保持一致 */
const LEVEL_LABEL = { crisis: '危机', alert: '预警', concern: '关注' }

/** 距时限还有多久。超时的判定由后端给（overdue 字段），这里只算"还剩多少" */
const formatRemain = (dueAt) => {
    const diff = new Date(dueAt).getTime() - Date.now()
    if (diff <= 0) return '0 分钟'
    const minutes = Math.floor(diff / 60000)
    if (minutes < 60) return `${minutes} 分钟`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours} 小时`
    return `${Math.floor(hours / 24)} 天`
}

/** 处理弹框：备注必填、转介可选 */
const handleDialog = reactive({ visible: false, alertId: 0, note: '', referral: '' })

const markHandled = (alert) => {
    handleDialog.alertId = alert.id
    handleDialog.note = ''
    handleDialog.referral = ''
    handleDialog.visible = true
}

/**
 * 确认处理。
 *
 * **备注必填** —— 这是刻意的。"已处理"三个字没有信息量，
 * 而下一个接手的人需要知道的是"你做了什么、对方现在怎么样"。
 * 一次点击就盖过去，等于把问题藏起来了。
 */
const confirmHandle = async () => {
    const note = handleDialog.note.trim()
    if (!note) {
        ElMessage.warning('请填写处理备注 —— 只点"已处理"的话，下一个人不知道发生了什么')
        return
    }
    await handleCrisisAlert(handleDialog.alertId, {
        note,
        referral: handleDialog.referral.trim(),
    })
    handleDialog.visible = false
    ElMessage.success('已记录处理结果')
    load()
}

/**
 * 撤回处理，退回待处理。
 *
 * 不加二次确认：这是个**低风险且可逆**的动作（撤回后还能再点处理），
 * 而需要撤回时往往正因为"发现点错了"，多一步确认只会碍事。
 * （对比：删除是不可逆的，那种才需要拦一下。）
 */
const markUnhandled = async (alert) => {
    await unhandleCrisisAlert(alert.id)
    ElMessage.success('已撤回，退回待处理')
    load()
}

/**
 * 取完整联系方式。
 *
 * 特意做成"点了才取"：这个调用会写审计流水，不能被轮询或预加载顺带触发 ——
 * 否则流水里会塞满"其实没人真看"的记录，审计就没意义了。
 */
const contact = reactive({})

const loadContact = async (alert) => {
    contact[alert.id] = await getCrisisContact(alert.id)
}

/* 完整对话：按需展开、按需拉取。
   不做成"默认全部展开"是因为：一屏铺开几十条消息会把预警本身淹没，
   而大多数预警只需要看快照就够了 —— 需要细看时再点开。 */
const expanded = reactive({})
const fullLoading = reactive({})
const fullDialog = reactive({})

const toggleFullDialog = async (alert) => {
    if (expanded[alert.id]) {
        expanded[alert.id] = false
        return
    }
    expanded[alert.id] = true

    // 已经拉过就不重复请求（收起再展开时用缓存）
    if (fullDialog[alert.id]) return

    fullLoading[alert.id] = true
    try {
        fullDialog[alert.id] = (await getCrisisAlertMessages(alert.id)) || []
    } finally {
        fullLoading[alert.id] = false
    }
}

/* ★ 实时推送：SSE 加速 + 轮询兜底
   两个都要 —— SSE 让警报"产生即弹出"，但连接可能断（网络切换、服务重启、代理超时），
   断的那段时间如果只有 SSE，就会漏掉警报。轮询负责兜住这种情况。
   反过来只轮询也行，但最坏会晚十几秒才看到。 */
let eventSource = null
let pollTimer = null
let aborter = null

const connectStream = () => {
    aborter = new AbortController()
    fetchEventSource('/api/crisis/alerts/stream', {
        headers: {
            Authorization: `Bearer ${localStorage.getItem('token')}`,
            Accept: 'text/event-stream',
        },
        signal: aborter.signal,
        onmessage: (event) => {
            // 只在「待处理」tab 时响应推送刷新 ——
            // 正看着历史记录时，来一条新预警不该把整个列表顶掉
            if (event.event === 'alert' && activeTab.value === 'pending') load()
        },
        onerror: () => {
            // 出错就让 fetch-event-source 自己退避重连；这里不抛，抛出去会停止重连
            return undefined
        },
    })
}

const startPolling = () => {
    pollTimer = setInterval(async () => {
        try {
            const res = await getCrisisPendingCount()
            // 数量变了才重新拉列表，没变化时这次轮询的成本就只是一次 count 查询。
            // 同样：只在「待处理」tab 才刷列表，看历史时别把列表顶掉
            if ((res?.count ?? 0) !== pendingCount.value && activeTab.value === 'pending') {
                await load()
            }
        } catch {
            /* 轮询失败静默 —— 不要因为一次失败弹提示打扰管理员 */
        }
    }, 15_000)
}

const stopAll = () => {
    aborter?.abort()
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
}

onMounted(() => {
    load()
    connectStream()
    startPolling()
})

// ★ 一定要清理：SSE 长连接不关的话，来回切页面会越积越多，
//   每个连接还在服务端占着一个 3 秒一次的查询定时器
onUnmounted(stopAll)
</script>

<style scoped lang="scss">
.crisis-page {
    padding: var(--space-6);

    .crisis-banner {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 14px 18px;
        margin-bottom: var(--space-5);
        border-radius: var(--radius-md);
        /* 默认按红色警报显示 */
        border: 1px solid var(--el-color-danger);
        background: var(--el-color-danger-light-9);
        color: var(--el-color-danger-dark-2);

        /* 只有黄色警报时才换成黄色。
           文字用 dark-2 而不是原色 —— warning 那个橙黄当背景上的文字太亮，读不清。 */
        &.is-yellow {
            border-color: var(--el-color-warning);
            background: var(--el-color-warning-light-9);
            color: var(--el-color-warning-dark-2);
        }

        .banner-icon {
            font-size: 20px;
        }

        strong {
            font-size: 18px;
        }

        .banner-hint {
            margin-left: auto;
            font-size: 13px;
            opacity: 0.85;
        }
    }

    .alert-list {
        display: flex;
        flex-direction: column;
        gap: var(--space-4);
    }

    /* 两级警报：红 / 黄。
       整块都带色调，而不只是左边一条竖线 —— 列表一屏能看到七八条时，
       只靠左侧色带需要逐条去看，染上底色才能"扫一眼就知道哪条是红的"。
       底色用 light-9（最淡的一档），够醒目又不刺眼；
       而且 Element Plus 的暗色变量会自动把它压暗，深色主题下不会变成一片亮块。 */
    /* 三级配色。默认按最低档（关注）渲染，往上覆盖 ——
       这样将来再加档位时，最坏情况是"显示成最低档"，不会变成没有样式。
         关注 → 蓝灰（安静，不催人）
         预警 → 黄（当天要处理）
         危机 → 红（马上冲过去） */
    .alert-item {
        padding: var(--space-4) var(--space-5);
        border-radius: var(--radius-md);
        border: 1px solid var(--el-color-info-light-7);
        border-left: 4px solid var(--el-color-info);
        background: var(--el-color-info-light-9);

        &.level-alert {
            border-color: var(--el-color-warning-light-7);
            border-left-color: var(--el-color-warning);
            background: var(--el-color-warning-light-9);
        }

        &.level-crisis {
            border-color: var(--el-color-danger-light-7);
            border-left-color: var(--el-color-danger);
            background: var(--el-color-danger-light-9);
        }

        &.handled {
            opacity: 0.55;
        }

        .alert-head {
            display: flex;
            align-items: center;
            gap: 10px;
            margin-bottom: 10px;

            .level-tag {
                padding: 2px 8px;
                border-radius: var(--radius-xs);
                font-size: 12px;
                color: var(--el-color-white);
                background: var(--el-color-info); // 默认 = 关注

                &.level-tag--alert {
                    background: var(--el-color-warning);
                }
                &.level-tag--crisis {
                    background: var(--el-color-danger);
                }
            }

            /* 「规则判定」标识：没有 AI Key 时的降级提示。
               用虚线框 —— 视觉上就表示"这条不是常规判断"，
               不用点开也能看出它和模型判的那条不一样。 */
            .rule-badge {
                padding: 1px 6px;
                border-radius: var(--radius-xs);
                border: 1px dashed var(--el-color-warning);
                font-size: 11px;
                color: var(--el-color-warning-dark-2);
                background: var(--el-color-warning-light-8);
            }

            .escalated-badge {
                padding: 1px 6px;
                border-radius: var(--radius-xs);
                font-size: 11px;
                color: var(--el-color-danger-dark-2);
                background: var(--el-color-danger-light-8);
            }

            .due-badge {
                padding: 1px 6px;
                border-radius: var(--radius-xs);
                font-size: 11px;
                color: var(--color-text-muted);
                background: var(--color-surface-alt);

                /* 超时：满色红底，一眼能挑出来 */
                &.is-overdue {
                    color: var(--el-color-white);
                    background: var(--el-color-danger);
                    font-weight: var(--font-weight-semibold);
                }
            }

            .alert-user {
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
            }

            .alert-time {
                color: var(--color-text-muted);
                font-size: 13px;
            }

            .alert-status {
                margin-left: auto;
                font-size: 12px;
                color: var(--color-text-muted);
            }
        }

        .alert-reason {
            margin: 0 0 10px;
            color: var(--color-text-primary);
            font-size: 14px;
        }

        .alert-excerpt {
            margin: 0 0 10px;
            padding: 12px 14px;
            border-radius: var(--radius-sm);
            /* 用卡片色（而不是 surface-alt 的灰）：
               外层卡片已经染了红/黄，这里再叠一层中性灰会显脏；
               改成浅色内嵌块，层次反而更清楚 —— 像"彩色信封里的白纸"。 */
            background: var(--color-surface);
            border: 1px solid var(--color-border-light);
            color: var(--color-text-secondary);
            font-size: 13px;
            line-height: 1.7;
            white-space: pre-wrap;
            word-break: break-word;
            font-family: var(--font-family);
        }

        .alert-contact {
            display: flex;
            align-items: center;
            gap: 10px;
            margin-bottom: 10px;
            padding: 8px 12px;
            border-radius: var(--radius-sm);
            /* 原来用 tint-primary（绿调）—— 那在红色警报卡上会变成"红底绿块"，
               像两个不相干的组件粘在一起。改成和对话框一致的内嵌浅色块。 */
            background: var(--color-surface);
            border: 1px solid var(--color-border-light);

            .contact-label {
                flex-shrink: 0;
                font-size: 12px;
                color: var(--color-text-muted);
            }

            .contact-masked {
                font-size: 13px;
                color: var(--color-text-secondary);
                font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                letter-spacing: 1px;
            }

            .contact-full {
                font-size: 14px;
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                /* 一键全选：管理员要复制号码去打电话，省得用鼠标拖 */
                user-select: all;
            }

            .contact-audit {
                margin-left: auto;
                font-size: 12px;
                color: var(--el-color-warning);
            }
        }

        .alert-foot {
            display: flex;
            align-items: center;
            gap: 12px;

            .alert-keywords {
                font-size: 12px;
                color: var(--color-text-muted);
                flex: 1;
                word-break: break-all;
            }
        }

        /* 处理备注。和对话框、联系方式块一致，用内嵌浅色块 —— 卡片本身是染色的。
           左边一条绿线：一眼能分清"这是我同事的处理结论"，不是原始数据。 */
        .handle-note {
            margin-top: 10px;
            padding: 10px 12px;
            border-radius: var(--radius-sm);
            background: var(--color-surface);
            border: 1px solid var(--color-border-light);
            border-left: 3px solid var(--el-color-success);

            .note-label {
                display: block;
                margin-bottom: 4px;
                font-size: 12px;
                color: var(--color-text-muted);
            }

            .note-body {
                margin: 0;
                font-size: 13px;
                line-height: 1.7;
                color: var(--color-text-primary);
                white-space: pre-wrap;
                word-break: break-word;
            }

            .note-referral {
                margin: 6px 0 0;
                font-size: 12px;
                color: var(--color-text-secondary);
            }
        }

        /* 完整对话。做成可滚动的固定高度：
           一次预警可能有几百条消息，不限制高度会把页面拉得没法用。
           重点在**用户说了什么**，所以用户消息正常显示、AI 回复降低对比度。 */
        .full-dialog {
            margin-top: 12px;
            padding-top: 12px;
            border-top: 1px dashed var(--color-border-light);
            max-height: 420px;
            overflow-y: auto;

            .full-msg {
                padding: 8px 10px;
                margin-bottom: 6px;
                border-radius: var(--radius-sm);
                /* 同上：在染色的卡片里用浅色内嵌块，别用中性灰 */
                background: var(--color-surface);
                border: 1px solid var(--color-border-light);

                &.from-ai {
                    opacity: 0.62;
                }

                .msg-head {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    margin-bottom: 4px;

                    .msg-role {
                        font-size: 12px;
                        font-weight: var(--font-weight-semibold);
                        color: var(--color-text-primary);
                    }

                    .msg-time {
                        font-size: 12px;
                        color: var(--color-text-muted);
                    }
                }

                .msg-content {
                    margin: 0;
                    font-size: 13px;
                    line-height: 1.7;
                    color: var(--color-text-secondary);
                    white-space: pre-wrap;
                    word-break: break-word;
                }
            }

            .empty-dialog {
                margin: 0;
                padding: 12px;
                text-align: center;
                font-size: 13px;
                color: var(--color-text-muted);
            }
        }
    }
}

@media (max-width: 900px) {
    .crisis-page {
        padding: var(--space-4);

        .crisis-banner { flex-wrap: wrap; }
        .crisis-banner .banner-hint { margin-left: 0; }
        .alert-item .alert-head,
        .alert-item .alert-contact,
        .alert-item .alert-foot { flex-wrap: wrap; }
        .alert-item .alert-head .alert-status { margin-left: 0; }
        .alert-item .alert-contact { overflow-wrap: anywhere; }
        .alert-item .alert-foot .alert-keywords { flex-basis: 100%; }
    }
}
</style>
