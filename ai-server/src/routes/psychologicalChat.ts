import { Router } from 'express'
import { h } from '../middleware/errorHandler.js'
import { currentUserId } from '../middleware/auth.js'
import { execute, query, queryOne, withTransaction } from '../db.js'
import { MAX_CHAT_MESSAGE_LENGTH, type ChatMessage, streamChat } from '../services/aiService.js'
import { analyzeEmotion } from '../services/emotionService.js'
import * as dataService from '../services/dataService.js'
import { BusinessError, error, ok } from '../utils/result.js'
import { config } from '../config.js'

const router = Router()

/** 从 "session_123" 提取数据库会话 ID */
function extractSessionId(sessionId: string): number | null {
  if (sessionId?.startsWith('session_')) {
    const id = Number(sessionId.slice('session_'.length))
    return Number.isSafeInteger(id) && id > 0 ? id : null
  }
  return null
}

function formatSessionTitle(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `宁渡AI助手 - ${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** 开启会话：创建会话记录 + 保存初始用户消息 */
router.post('/session/start', h(async (req, res) => {
  const userId = currentUserId(req)
  const { sessionTitle, initialMessage } = req.body as { sessionTitle?: string; initialMessage?: string }
  const cleanInitialMessage = initialMessage?.trim() || ''
  const cleanTitle = sessionTitle?.trim() || ''
  if (!cleanInitialMessage) throw new BusinessError('初始消息不能为空', '400')
  if (cleanInitialMessage.length > MAX_CHAT_MESSAGE_LENGTH) throw new BusinessError(`消息不能超过${MAX_CHAT_MESSAGE_LENGTH}字`, '400')
  if (cleanTitle.length > 200) throw new BusinessError('会话标题不能超过200字', '400')

  const insertId = await withTransaction(async (connection) => {
    const [sessionResult] = await connection.execute(
      'INSERT INTO consultation_session(user_id, session_title, started_at) VALUES(?,?,NOW())',
      [userId, cleanTitle || formatSessionTitle()],
    )
    const sessionId = (sessionResult as { insertId: number }).insertId
    await connection.execute(
      'INSERT INTO consultation_message(session_id, sender_type, message_type, content, created_at) VALUES(?,1,1,?,NOW())',
      [sessionId, cleanInitialMessage],
    )
    return sessionId
  })

  res.json(ok({
    sessionId: `session_${insertId}`,
    userHash: userId,
    initialMessage: cleanInitialMessage,
    startTime: Date.now(),
    expiryTime: Date.now() + 86400000, // 24 小时
    messageCount: 1,
    status: 'ACTIVE',
  }))
}))

/** SSE 流式对话（协议与 Java 版一致：event:message 传片段，event:done 收尾） */
router.post('/stream', h(async (req, res) => {
  const userId = currentUserId(req)
  const { sessionId, userMessage } = req.body as { sessionId?: string; userMessage?: string }

  // SSE 响应头
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const sendFragment = (fragment: string) => {
    sendEvent('message', { code: '200', msg: '操作成功', data: { content: fragment, type: 'normal' } })
  }

  try {
    const dbSessionId = extractSessionId(String(sessionId ?? ''))
    const cleanMessage = userMessage?.trim() || ''
    if (dbSessionId == null) throw new BusinessError('会话ID格式错误')
    if (!cleanMessage) throw new BusinessError('消息不能为空', '400')
    if (cleanMessage.length > MAX_CHAT_MESSAGE_LENGTH) throw new BusinessError(`消息不能超过${MAX_CHAT_MESSAGE_LENGTH}字`, '400')

    // 校验会话归属（非管理员只能聊自己的会话）
    const session = await queryOne<{ user_id: number }>(
      'SELECT user_id FROM consultation_session WHERE id = ?',
      [dbSessionId],
    )
    if (!session) throw new BusinessError('会话不存在')
    if (session.user_id !== userId && req.user?.roleType !== 2) {
      throw new BusinessError('无权访问该会话')
    }

    // 初始消息在 session/start 时已保存，避免重复入库
    const count = await queryOne<{ c: number }>(
      'SELECT COUNT(*) AS c FROM consultation_message WHERE session_id = ?',
      [dbSessionId],
    )
    let isInitial = false
    if (Number(count?.c) === 1) {
      const last = await queryOne<{ sender_type: number; content: string }>(
        'SELECT sender_type, content FROM consultation_message WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
        [dbSessionId],
      )
      isInitial = !!last && last.sender_type === 1 && last.content === cleanMessage
    }
    if (!isInitial) {
      await execute(
        'INSERT INTO consultation_message(session_id, sender_type, message_type, content, created_at) VALUES(?,1,1,?,NOW())',
        [dbSessionId, cleanMessage],
      )
    }

    // 重启后从数据库恢复最近窗口，保持模型上下文与历史记录一致
    const recentMessages = await query<{ sender_type: number; content: string }>(
      'SELECT sender_type, content FROM consultation_message WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 30',
      [dbSessionId],
    )
    const restoredHistory: ChatMessage[] = recentMessages.reverse().map((message) => ({
      role: message.sender_type === 1 ? 'user' : 'assistant',
      content: message.content,
    }))
    // 当前用户消息已经在本轮请求前写入数据库，避免再次作为历史传给模型。
    const lastRestored = restoredHistory.at(-1)
    if (lastRestored?.role === 'user' && lastRestored.content === cleanMessage) restoredHistory.pop()

    // 流式输出（50ms 节奏与 Java 版 delayElements 一致，前端逐字渲染）
    const conversationId = `conversation_${dbSessionId}`
    let fullResponse = ''
    for await (const fragment of streamChat(conversationId, cleanMessage, userId, restoredHistory)) {
      fullResponse += fragment
      sendFragment(fragment)
      await new Promise((r) => setTimeout(r, 50))
      // 客户端断开检测：req.destroyed 在请求体读完后恒为 true，不能用；
      // res.closed 才表示底层连接已关闭（Node 18.2+）
      if (res.closed || res.writableEnded) return
    }

    // 保存 AI 完整回复
    await execute(
      'INSERT INTO consultation_message(session_id, sender_type, message_type, content, ai_model, created_at) VALUES(?,2,1,?,?,NOW())',
      [dbSessionId, fullResponse, config.ai.enabled ? config.ai.model : 'mock'],
    )

    // 先发 done（前端立即解锁输入框并刷新情绪），情绪分析放后台异步执行，
    // 避免大模型分析耗时阻塞流结束、面板长时间停留在旧值
    sendEvent('done', {})
    res.end()

    // 情绪分析：基于该会话近期用户消息，写入会话（不 await，失败不阻断对话主流程）
    ;(async () => {
      try {
        const userMsgs = await query<{ content: string }>(
          'SELECT content FROM consultation_message WHERE session_id = ? AND sender_type = 1 ORDER BY created_at, id',
          [dbSessionId],
        )
        const analysis = await analyzeEmotion(userMsgs.map(r => r.content))
        await execute(
          'UPDATE consultation_session SET last_emotion_analysis = ?, last_emotion_updated_at = NOW() WHERE id = ?',
          [JSON.stringify(analysis), dbSessionId],
        )
      } catch (err) {
        console.error('[emotion] 情绪分析失败:', err instanceof Error ? err.message : err)
      }
    })()
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI回复失败'
    const code = err instanceof BusinessError ? err.code : '-1'
    // 错误也通过 SSE 返回（前端 onmessage 里按 code 非 200 处理）
    sendEvent('message', error(code, msg, null))
    sendEvent('done', {})
    res.end()
  }
}))

/** 会话分页列表 */
router.get('/sessions', h(async (req, res) => {
  res.json(ok(await dataService.sessionPage(req, req.query)))
}))

router.delete('/sessions/:sessionId', h(async (req, res) => {
  await dataService.deleteSession(req, Number(req.params.sessionId))
  res.json(ok())
}))

/** 重命名会话（默认标题是「解愠 - 创建时间」，用户想改成自己的说法） */
router.put('/sessions/:sessionId/title', h(async (req, res) => {
  const { sessionTitle } = req.body as { sessionTitle?: string }
  await dataService.renameSession(req, Number(req.params.sessionId), sessionTitle ?? '')
  res.json(ok())
}))

/** 会话消息记录 */
router.get('/sessions/:sessionId/messages', h(async (req, res) => {
  res.json(ok(await dataService.sessionMessages(req, Number(req.params.sessionId))))
}))

/** 会话情绪分析（无记录时返回兜底值，与 Java 版一致） */
router.get('/session/:sessionId/emotion', h(async (req, res) => {
  const raw = String(req.params.sessionId)
  const id = raw.startsWith('session_') ? Number(raw.slice(8)) : Number(raw)
  if (!Number.isFinite(id)) throw new BusinessError('会话ID格式错误', '400')
  res.json(ok(await dataService.sessionEmotion(req, id)))
}))

export default router
