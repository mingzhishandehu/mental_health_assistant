import { Router } from 'express'
import { h } from '../middleware/errorHandler.js'
import { currentUserId, requireAdmin, requireSuperAdmin } from '../middleware/auth.js'
import * as crisisService from '../services/crisisService.js'
import { ok } from '../utils/result.js'

/**
 * 高危预警接口。
 *
 * ## 权限：普通管理员**和**最高管理员都能访问
 * 这正是分级设计的意义 ——
 *   平时：普通管理员看不到用户的任何对话内容（只有情绪、统计）
 *   有人出现危机时：所有管理员都能收到，并且能看到**预警里那一段对话快照**
 *
 * 注意"看到的是快照"这一点很关键：预警里存的是触发那一刻的上下文（`excerpt`），
 * 不是"给管理员打开那个用户的会话"。所以**不需要为此放宽会话读取权限** ——
 * 一个人知道同事的倾诉史和知道"他今天说了想死"，是两件完全不同的事。
 */
const router = Router()

/** SSE 推送间隔：3 秒够"接近实时"，又不会把库查爆 */
const SSE_POLL_INTERVAL_MS = 3_000
/** SSE 连接最长维持 30 分钟，到点主动断开让前端重连 —— 防止半开连接慢慢堆积 */
const SSE_MAX_LIFETIME_MS = 30 * 60 * 1000

/** 预警列表（未处理在前）。带 ?status=handled 时只看历史记录，按时间倒序 */
router.get(
  '/alerts',
  h(async (req, res) => {
    requireAdmin(req)
    const limit = Math.min(200, Number(req.query.limit) || 50)
    const status = req.query.status === 'pending' || req.query.status === 'handled'
      ? (req.query.status as 'pending' | 'handled')
      : undefined
    res.json(ok(await crisisService.listAlerts(limit, status)))
  }),
)

/** 待处理数量 —— 前端轮询兜底时只取这个数，比拉整个列表便宜得多 */
router.get(
  '/alerts/pending-count',
  h(async (req, res) => {
    requireAdmin(req)
    res.json(ok({ count: await crisisService.countPendingAlerts() }))
  }),
)

/**
 * 读取该预警对应会话的**完整对话**。
 *
 * 注意这里用的是 `requireAdmin` 而不是 `requireSuperAdmin` ——
 * **两类管理员都能看**。这就是"危机时打破隔离"的落点：
 * 平时普通管理员看不到任何对话，但一旦有人出现危机，他必须能看到完整上下文，
 * 否则只有孤零零一句"我想死"，根本判断不出该不该立即介入。
 *
 * 边界靠"必须先有预警"来保证：没有预警就没有 alertId，也就没有入口。
 */
router.get(
  '/alerts/:alertId/messages',
  h(async (req, res) => {
    requireAdmin(req)
    res.json(ok(await crisisService.sessionMessagesByAlert(Number(req.params.alertId))))
  }),
)

/**
 * 查看该预警对应用户的**完整**联系方式。
 *
 * 两类管理员都能调 —— 危机干预必须能联系到人，这是这个接口存在的理由。
 * 但**每一次调用都会写一条审计流水**（谁、何时、看了谁、从哪个 IP）。
 *
 * 列表接口只给掩码，完整值只能从这里拿 —— 这是"默认最小暴露 + 需要时留痕"的两段式。
 */
router.get(
  '/alerts/:alertId/contact',
  h(async (req, res) => {
    requireAdmin(req)
    res.json(
      ok(
        await crisisService.getUserContact(
          Number(req.params.alertId),
          currentUserId(req),
          req.ip || req.socket?.remoteAddress || undefined,
          req.get('user-agent') || undefined,
        ),
      ),
    )
  }),
)

/**
 * 联系方式查看流水。
 *
 * **只有超管能看** —— 否则"谁看了谁"这件事本身就成了新的泄露面：
 * 普通管理员能看到同事在查哪些用户，等于多了一条侧信道。
 */
router.get(
  '/contact-views',
  h(async (req, res) => {
    requireSuperAdmin(req)
    res.json(ok(await crisisService.listContactViews(Number(req.query.limit) || 100)))
  }),
)

/** 标记已处理（会记下是哪个管理员做的） */
router.put(
  '/alerts/:alertId/handle',
  h(async (req, res) => {
    requireAdmin(req)
    await crisisService.handleAlert(Number(req.params.alertId), currentUserId(req))
    res.json(ok())
  }),
)

/** 撤回处理，退回待处理 —— 误判和"两个人同时在看"都需要可纠正 */
router.put(
  '/alerts/:alertId/unhandle',
  h(async (req, res) => {
    requireAdmin(req)
    await crisisService.unhandleAlert(Number(req.params.alertId))
    res.json(ok())
  }),
)

/**
 * 实时推送（SSE）。
 *
 * 实现上刻意**不引入内存事件总线**，而是每隔几秒查一次"有没有比上次更大的 id"。
 * 理由：本项目可能被部署成多个实例，内存总线会导致
 * "A 实例产生的预警，只有连在 A 上的后台能看到"。
 * 轮询库虽然笨一点，但**在什么部署形态下都是对的**。
 *
 * 推的内容只有 `{ latestId, pending }`，不推预警正文 —— 前端收到后自己去拉列表。
 * 这样前端不必处理增量合并，中途断线也不会漏掉某条。
 */
router.get(
  '/alerts/stream',
  h(async (req, res) => {
    requireAdmin(req)

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders?.()

    let lastId = await crisisService.maxAlertId()
    const startedAt = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      if (res.writableEnded) return

      if (Date.now() - startedAt > SSE_MAX_LIFETIME_MS) {
        // 主动断开，前端会自动重连。比留着一个可能已经半死的连接强。
        res.end()
        return
      }

      try {
        const newId = await crisisService.hasNewAlertSince(lastId)
        if (newId) {
          lastId = newId
          const pending = await crisisService.countPendingAlerts()
          res.write(`event: alert\ndata: ${JSON.stringify({ latestId: newId, pending })}\n\n`)
        } else {
          // 心跳：注释行不会被 EventSource 当成事件，但能让中间的代理知道连接还活着
          res.write(': ping\n\n')
        }
      } catch (error) {
        console.warn(
          `[crisis] SSE 查询失败: ${error instanceof Error ? error.message : String(error)}`,
        )
      }

      timer = setTimeout(tick, SSE_POLL_INTERVAL_MS)
    }

    void tick()

    req.on('close', () => {
      if (timer) clearTimeout(timer)
    })
  }),
)

export default router
