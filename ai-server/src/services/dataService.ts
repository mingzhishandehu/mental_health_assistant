import type { Request } from 'express'
import { execute, query, queryOne, scalar, withTransaction } from '../db.js'
import { BusinessError } from '../utils/result.js'
import { currentUserId, isAdmin, isSuperAdmin, requireAdmin } from '../middleware/auth.js'
import { analyzeEmotion } from './emotionService.js'

/* ---------------- 小工具（对齐 Java AppDataService 的私有方法） ---------------- */

function positiveInt(value: unknown, fallback: number): number {
  const n = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function text(value: unknown): string {
  return value == null ? '' : String(value)
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return value
  const s = text(value)
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function splitTags(tags: string | null): string[] {
  return tags && tags.trim() ? tags.split(',') : []
}

function pageResult(records: unknown[], total: number) {
  return { records, total }
}

type Params = Record<string, any>

/* ---------------- 知识分类 / 文章 ---------------- */

export async function categoryTree() {
  return query('SELECT id, category_name AS categoryName FROM knowledge_category WHERE status = 1 ORDER BY sort_order, id')
}

const ARTICLE_SELECT =
  'SELECT a.id, a.title, a.summary, a.content, a.cover_image AS coverImage, a.category_id AS categoryId, ' +
  'c.category_name AS categoryName, a.author_id AS authorId, a.author_name AS authorName, a.tags, a.status, ' +
  'a.read_count AS readCount, a.published_at AS publishedAt, a.created_at AS createdAt, a.updated_at AS updatedAt ' +
  'FROM knowledge_article a LEFT JOIN knowledge_category c ON c.id = a.category_id '

export async function articlePage(params: Params, publishedOnly: boolean) {
  const page = positiveInt(params.currentPage ?? params.pageNum, 1)
  const size = Math.min(100, positiveInt(params.size ?? params.pageSize, 10))
  const args: unknown[] = []
  let where = 'WHERE 1=1 '
  if (publishedOnly) where += 'AND a.status = 1 '
  if (hasText(params.title)) {
    where += 'AND a.title LIKE ? '
    args.push(`%${params.title}%`)
  }
  if (hasText(params.categoryId)) {
    where += 'AND a.category_id = ? '
    args.push(params.categoryId)
  }
  if (hasText(params.status) && !publishedOnly) {
    where += 'AND a.status = ? '
    args.push(params.status)
  }
  const total = Number((await scalar(`SELECT COUNT(*) FROM knowledge_article a LEFT JOIN knowledge_category c ON c.id = a.category_id ${where}`, args)) ?? 0)

  let sort = 'a.updated_at'
  if (params.sortField === 'readCount') sort = 'a.read_count'
  if (params.sortField === 'publishedAt') sort = 'a.published_at'
  const direction = String(params.sortDirection).toLowerCase() === 'asc' ? 'ASC' : 'DESC'

  const records = await query<any>(
    `${ARTICLE_SELECT}${where}ORDER BY ${sort} ${direction} LIMIT ? OFFSET ?`,
    [...args, size, (page - 1) * size],
  )
  for (const r of records) r.tagArray = splitTags(r.tags)
  return pageResult(records, total)
}

export async function articleDetail(id: number, incrementRead: boolean, publishedOnly = false) {
  if (incrementRead) {
    await execute('UPDATE knowledge_article SET read_count = read_count + 1 WHERE id = ? AND status = 1', [id])
  }
  const visibility = publishedOnly ? 'AND a.status = 1' : ''
  const article = await queryOne<any>(`${ARTICLE_SELECT}WHERE a.id = ? ${visibility}`, [id])
  if (!article) throw new BusinessError('文章不存在')
  article.tagArray = splitTags(article.tags)
  return article
}

export async function saveArticle(req: Request, data: Params, articleId: number | null) {
  requireAdmin(req)
  const userId = currentUserId(req)
  const title = text(data.title)
  const content = text(data.content)
  const categoryId = toNumber(data.categoryId)
  if (!title.trim() || !content.trim() || categoryId == null) {
    throw new BusinessError('文章标题、分类和内容不能为空')
  }
  const tags = text(data.tags)
  const cover = text(data.coverImage)
  const summary = text(data.summary)

  if (articleId == null) {
    await execute(
      'INSERT INTO knowledge_article(title, summary, content, cover_image, category_id, author_id, author_name, tags, status) ' +
        "SELECT ?,?,?,?,?,id,COALESCE(NULLIF(nickname,''),username),?,0 FROM `user` WHERE id = ?",
      [title, summary, content, cover, categoryId, tags, userId],
    )
    const created = await queryOne<{ id: number }>(
      'SELECT id FROM knowledge_article WHERE author_id = ? ORDER BY id DESC LIMIT 1',
      [userId],
    )
    return articleDetail(created!.id, false)
  }
  await execute(
    'UPDATE knowledge_article SET title=?, summary=?, content=?, cover_image=?, category_id=?, tags=? WHERE id=?',
    [title, summary, content, cover, categoryId, tags, articleId],
  )
  return articleDetail(articleId, false)
}

export async function changeArticleStatus(req: Request, id: number, status: number) {
  requireAdmin(req)
  await execute(
    'UPDATE knowledge_article SET status=?, published_at=CASE WHEN ?=1 THEN COALESCE(published_at, CURRENT_TIMESTAMP) ELSE published_at END WHERE id=?',
    [status, status, id],
  )
}

export async function deleteArticle(req: Request, id: number) {
  requireAdmin(req)
  await execute('DELETE FROM knowledge_article WHERE id = ?', [id])
}

/* ---------------- 情绪日记 ---------------- */

/** 把日记内容组装成情绪分析服务的输入文本 */
function diaryAnalysisInput(data: Params, score: number): string {
  const dominantEmotion = text(data.dominantEmotion)
  const triggers = text(data.emotionTriggers)
  const content = text(data.diaryContent)
  return [
    `今日主要情绪：${dominantEmotion || '未标记'}，情绪评分：${score}/10`,
    triggers.trim() ? `情绪触发因素：${triggers}` : '',
    content.trim() ? `今日感想：${content}` : '',
  ].filter(Boolean).join('\n')
}

export async function addDiary(req: Request, data: Params) {
  const userId = currentUserId(req)
  const date = text(data.diaryDate)
  const score = toNumber(data.moodScore)
  if (!date.trim() || score == null) throw new BusinessError('日期和情绪评分不能为空')
  const { insertId } = await execute(
    'INSERT INTO emotion_diary(user_id, diary_date, mood_score, dominant_emotion, emotion_triggers, diary_content, sleep_quality, stress_level) VALUES(?,?,?,?,?,?,?,?)',
    [
      userId,
      date,
      score,
      text(data.dominantEmotion),
      text(data.emotionTriggers),
      text(data.diaryContent),
      toNumber(data.sleepQuality),
      toNumber(data.stressLevel),
    ],
  )
  // 生成 AI 情绪分析并写入，供历史记录点击卡片后展示
  const analysis = await analyzeEmotion([diaryAnalysisInput(data, score)])
  await execute('UPDATE emotion_diary SET ai_emotion_analysis = ? WHERE id = ?', [JSON.stringify(analysis), insertId])
  return { success: true }
}

const DIARY_SELECT =
  'SELECT d.id, d.diary_date AS diaryDate, d.mood_score AS moodScore, d.dominant_emotion AS dominantEmotion, ' +
  'd.emotion_triggers AS emotionTriggers, d.diary_content AS diaryContent, d.sleep_quality AS sleepQuality, ' +
  'd.stress_level AS stressLevel, d.ai_emotion_analysis AS aiEmotionAnalysis, d.created_at AS createdAt, d.updated_at AS updatedAt '

export async function myDiaryPage(req: Request, params: Params) {
  const userId = currentUserId(req)
  const page = positiveInt(params.currentPage, 1)
  const size = Math.min(100, positiveInt(params.size, 10))
  const args: unknown[] = [userId]
  let where = 'WHERE d.user_id = ? '
  if (hasText(params.startDate)) {
    where += 'AND d.diary_date >= ? '
    args.push(params.startDate)
  }
  if (hasText(params.endDate)) {
    where += 'AND d.diary_date <= ? '
    args.push(params.endDate)
  }
  const total = Number((await scalar(`SELECT COUNT(*) FROM emotion_diary d ${where}`, args)) ?? 0)
  const records = await query(
    `${DIARY_SELECT}FROM emotion_diary d ${where}ORDER BY d.diary_date DESC, d.created_at DESC, d.id DESC LIMIT ? OFFSET ?`,
    [...args, size, (page - 1) * size],
  )
  return pageResult(records, total)
}

export async function diaryPage(req: Request, params: Params) {
  requireAdmin(req)
  const page = positiveInt(params.current ?? params.currentPage, 1)
  const size = Math.min(100, positiveInt(params.size, 10))
  const args: unknown[] = []
  let where = 'WHERE 1=1 '
  if (hasText(params.userId)) {
    where += 'AND d.user_id = ? '
    args.push(params.userId)
  }
  const range = params.moodScreRange
  if (typeof range === 'string' && /^[1-9]-(10|[1-9])$/.test(range)) {
    const [min, max] = range.split('-').map(Number)
    where += 'AND d.mood_score BETWEEN ? AND ? '
    args.push(min, max)
  }
  const from = 'FROM emotion_diary d LEFT JOIN `user` u ON u.id = d.user_id '
  const total = Number((await scalar(`SELECT COUNT(*) ${from}${where}`, args)) ?? 0)
  const records = await query(
    'SELECT d.id, d.user_id AS userId, u.username, u.nickname, ' +
      'd.diary_date AS diaryDate, d.mood_score AS moodScore, d.dominant_emotion AS dominantEmotion, ' +
      'd.emotion_triggers AS emotionTriggers, d.diary_content AS diaryContent, d.sleep_quality AS sleepQuality, ' +
      'd.stress_level AS stressLevel, d.ai_emotion_analysis AS aiEmotionAnalysis, d.created_at AS createdAt, d.updated_at AS updatedAt ' +
      `${from}${where}ORDER BY d.diary_date DESC, d.id DESC LIMIT ? OFFSET ?`,
    [...args, size, (page - 1) * size],
  )
  return pageResult(records, total)
}

export async function deleteDiary(req: Request, id: number) {
  requireAdmin(req)
  await execute('DELETE FROM emotion_diary WHERE id = ?', [id])
}

/* ---------------- 咨询会话 ---------------- */

async function ensureSessionAccess(req: Request, sessionId: number) {
  // ⚠️ 这里原来是 `if (isAdmin(req)) return`。
  //    后果是：**只要登录成管理员，就能看所有人的心理倾诉全文** ——
  //    甚至连会话归属都不用对。而倾诉内容是心理场景里最高敏感级别的数据，
  //    "管理员"这个身份本身并不构成查看它的理由。
  //
  //    现在收紧成：只有**最高管理员**（学校唯一的那一个）能看任意会话。
  //    普通管理员看不到 —— 他们需要了解用户状态时，走情绪分析、看板，
  //    或者等**高危预警**（那条路径只暴露触发时那一段对话，而不是全部倾诉史）。
  if (isSuperAdmin(req)) return

  const userId = currentUserId(req)
  const count = await scalar('SELECT COUNT(*) FROM consultation_session WHERE id = ? AND user_id = ?', [sessionId, userId])
  if (Number(count) === 0) throw new BusinessError('无权访问该会话')
}

export async function sessionPage(req: Request, params: Params) {
  const userId = currentUserId(req)

  // 这里原来判断的是 `isAdmin` —— 普通管理员也能拉到**所有人**的会话列表，
  // 而列表项里带着 lastMessageContent（消息原文）。等于管理员扫一眼列表，
  // 就知道谁在为什么痛苦。现在收紧：只有最高管理员能看全部，
  // 普通管理员看到的东西和普通用户完全一致（只有自己的会话）。
  const canSeeAll = isSuperAdmin(req)

  const page = positiveInt(params.pageNum ?? params.currentPage, 1)
  const size = Math.min(100, positiveInt(params.pageSize ?? params.size, 10))
  const args: unknown[] = []
  const where = canSeeAll ? 'WHERE 1=1' : 'WHERE s.user_id = ?'
  if (!canSeeAll) args.push(userId)

  const total = Number((await scalar(`SELECT COUNT(*) FROM consultation_session s ${where}`, args)) ?? 0)
  const records = await query(
    'SELECT s.id, s.user_id AS userId, u.nickname AS userNickname, s.session_title AS sessionTitle, s.started_at AS startedAt, ' +
      'COUNT(m.id) AS messageCount, MAX(m.created_at) AS lastMessageTime, ' +
      // 会话「跨度」：首条到末条消息的时间差。前端读的就是这个字段，
      // 之前没查出来，那边写的是 `|| 0`，于是每条都显示"0 分钟"。
      // 用 MIN/MAX 而不是 started_at —— 后者是"创建会话"的时刻，和真正开口可能隔着一段。
      //
      // 字段名用 span 而不是 duration：这个数**不是"聊了多久"**，
      // 用户完全可能上午说一句、晚上回来说一句，中间十几个小时没在聊，但它全算进去了。
      // 叫 duration 会让后来者（包括我自己）以为是时长，进而把它当成一个更可靠的指标。
      'TIMESTAMPDIFF(MINUTE, MIN(m.created_at), MAX(m.created_at)) AS spanMinutes, ' +
      "SUBSTRING_INDEX(GROUP_CONCAT(m.content ORDER BY m.created_at DESC SEPARATOR '||'), '||', 1) AS lastMessageContent " +
      'FROM consultation_session s ' +
      'LEFT JOIN `user` u ON u.id = s.user_id ' +
      'LEFT JOIN consultation_message m ON m.session_id = s.id ' +
      `${where} GROUP BY s.id ` +
      // 按**最后活跃时间**排，不是创建时间 ——
      // 否则"上个月建的会话、今天还在聊"会被排到列表最底下，和用户直觉正好相反。
      // COALESCE 兜底：还没说过话的会话，退回用创建时间参与排序，免得排到最后。
      'ORDER BY COALESCE(MAX(m.created_at), s.started_at) DESC LIMIT ? OFFSET ?',
    [...args, size, (page - 1) * size],
  )
  return pageResult(records, total)
}

/** 会话名称长度上限 —— 前端也按这个校验，两边保持一致 */
export const MAX_SESSION_TITLE_LENGTH = 50

/**
 * 重命名会话。
 *
 * 归属校验直接复用 `ensureSessionAccess`（普通用户只能改自己的，管理员可以改任意会话）——
 * 这种"按 id 改数据"的接口最容易漏权限，复用现成的检查比再写一遍稳妥。
 */
export async function renameSession(req: Request, sessionId: number, title: string) {
  await ensureSessionAccess(req, sessionId)

  const clean = String(title ?? '').trim()
  if (!clean) throw new BusinessError('会话名称不能为空', '400')
  if (clean.length > MAX_SESSION_TITLE_LENGTH) {
    throw new BusinessError(`会话名称最多 ${MAX_SESSION_TITLE_LENGTH} 个字`, '400')
  }

  await execute('UPDATE consultation_session SET session_title = ? WHERE id = ?', [clean, sessionId])
}

export async function sessionMessages(req: Request, sessionId: number) {
  await ensureSessionAccess(req, sessionId)
  return query(
    'SELECT id, session_id AS sessionId, sender_type AS senderType, message_type AS messageType, content, ' +
      'emotion_tag AS emotionTag, ai_model AS aiModel, created_at AS createdAt ' +
      'FROM consultation_message WHERE session_id = ? ORDER BY created_at, id',
    [sessionId],
  )
}

export async function deleteSession(req: Request, sessionId: number) {
  await ensureSessionAccess(req, sessionId)
  await withTransaction(async (connection) => {
    await connection.execute('DELETE FROM consultation_message WHERE session_id = ?', [sessionId])
    await connection.execute('DELETE FROM consultation_session WHERE id = ?', [sessionId])
  })
}

const EMOTION_FALLBACK = {
  primaryEmotion: '中性',
  emotionScore: 50,
  isNegative: false,
  riskLevel: 0,
  suggestion: '我们才刚认识，多和我说说话，我才能更懂你呀',
  improvementSuggestions: [] as string[],
}

export async function sessionEmotion(req: Request, sessionId: number) {
  await ensureSessionAccess(req, sessionId)
  const row = await queryOne<{ last_emotion_analysis: string | null }>(
    'SELECT last_emotion_analysis FROM consultation_session WHERE id = ?',
    [sessionId],
  )
  if (row?.last_emotion_analysis) {
    try {
      return JSON.parse(row.last_emotion_analysis)
    } catch {
      /* 落兜底 */
    }
  }
  return EMOTION_FALLBACK
}

/* ---------------- 数据分析看板 ---------------- */

export async function analytics(req: Request) {
  requireAdmin(req)
  const totalUsers = await scalar('SELECT COUNT(*) FROM `user`')
  const activeUsers = await scalar(
    'SELECT COUNT(DISTINCT user_id) FROM consultation_session WHERE started_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)',
  )
  const totalDiaries = await scalar('SELECT COUNT(*) FROM emotion_diary')
  const todayNewDiaries = await scalar('SELECT COUNT(*) FROM emotion_diary WHERE diary_date = CURDATE()')
  const totalSessions = await scalar('SELECT COUNT(*) FROM consultation_session')
  const todayNewSessions = await scalar('SELECT COUNT(*) FROM consultation_session WHERE DATE(started_at) = CURDATE()')
  const avgMoodScore = await scalar('SELECT COALESCE(ROUND(AVG(mood_score), 1), 0) FROM emotion_diary')

  const systemOverview = { totalUsers, activeUsers, totalDiaries, todayNewDiaries, totalSessions, todayNewSessions, avgMoodScore }
  const emotionTrend = await query(
    'SELECT diary_date AS date, ROUND(AVG(mood_score), 1) AS avgMoodScore, COUNT(*) AS recordCount ' +
      'FROM emotion_diary GROUP BY diary_date ORDER BY diary_date DESC LIMIT 30',
  )
  const dailyTrend = await query(
    'SELECT DATE(started_at) AS date, COUNT(*) AS sessionCount, COUNT(DISTINCT user_id) AS userCount ' +
      'FROM consultation_session GROUP BY DATE(started_at) ORDER BY date DESC LIMIT 30',
  )
  const userActivity = await query(
    'SELECT d.date, COUNT(DISTINCT u.id) AS activeUsers, ' +
      'COUNT(DISTINCT CASE WHEN DATE(u.created_at) = d.date THEN u.id END) AS newUsers, ' +
      'COUNT(DISTINCT ed.user_id) AS diaryUsers, COUNT(DISTINCT cs.user_id) AS consultationUsers ' +
      'FROM (SELECT DISTINCT DATE(created_at) date FROM `user` UNION SELECT DISTINCT diary_date FROM emotion_diary ' +
      'UNION SELECT DISTINCT DATE(started_at) FROM consultation_session) d ' +
      'LEFT JOIN `user` u ON DATE(u.created_at) = d.date ' +
      'LEFT JOIN emotion_diary ed ON ed.diary_date = d.date ' +
      'LEFT JOIN consultation_session cs ON DATE(cs.started_at) = d.date ' +
      'GROUP BY d.date ORDER BY d.date DESC LIMIT 30',
  )
  return {
    systemOverview,
    emotionTrend,
    consultationStats: { totalSessions, avgDurationMinutes: 0, dailyTrend },
    userActivity,
  }
}

/* ---------------- 文件 ---------------- */

export async function saveFile(
  businessType: string | undefined,
  businessId: string | undefined,
  businessField: string | undefined,
  originalName: string,
  storedName: string,
  filePath: string,
  contentType: string,
  fileSize: number,
) {
  await execute(
    'INSERT INTO uploaded_file(business_type, business_id, business_field, original_name, stored_name, file_path, content_type, file_size) VALUES(?,?,?,?,?,?,?,?)',
    [businessType ?? null, businessId ?? null, businessField ?? null, originalName, storedName, filePath, contentType, fileSize],
  )
  return { filePath, originalName, fileSize }
}
