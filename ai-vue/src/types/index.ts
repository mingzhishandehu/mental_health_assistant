/**
 * 全局类型定义
 * 与后端 ai-spingboot 的 DTO / 数据库 schema 一一对应：
 * - Result<T>            -> common/Result.java
 * - UserLoginResponse    -> DTO/response/UserLoginResponseDTO.java
 * - StreamChatSession    -> AiService/StructOutPut.java (record StreamChatSession)
 * - ConsultMessage       -> DTO/response/ConsultationMessageResponseDTO.java
 * - KnowledgeArticle     -> schema.sql knowledge_article 表（后端返回 camelCase Map）
 * - EmotionDiary         -> schema.sql emotion_diary 表（后端返回 camelCase Map）
 * - EmotionAnalysis      -> service/AppDataService.java 情绪分析 JSON
 * - 分页结构             -> MyBatis-Plus 风格 { records, total, ... }
 */

/* ============================ 通用 ============================ */

/** 后端统一响应包装（注意：响应拦截器已解包，业务代码拿到的是 data 本身） */
export interface ApiResult<T = unknown> {
  code: string
  msg: string
  data: T
}

/** 分页请求参数 */
export interface PageParams {
  page?: number
  size?: number
  [key: string]: string | number | undefined
}

/** 分页响应结构（MyBatis-Plus 风格） */
export interface PageResult<T> {
  records: T[]
  total: number
  size?: number
  current?: number
  pages?: number
}

/* ============================ 用户 ============================ */

export interface LoginForm {
  username: string
  password: string
}

export interface RegisterForm {
  username: string
  email: string
  nickname?: string
  phone?: string
  password: string
  confirmPassword: string
  gender?: number
  userType?: number
  birthday?: string
}

/** UserLoginResponseDTO.UserDetailResponseDTO */
export interface UserInfo {
  id: number
  username: string
  email: string
  nickname: string | null
  avatar: string | null
  phone: string | null
  gender: number | null
  genderDisplayName?: string
  birthday: string | null
  /** 1: 普通用户 2: 管理员 */
  userType: number
  userTypeDisplayName?: string
  /** 0: 禁用 1: 正常 */
  status: number
  statusDisplayName?: string
  displayName?: string
  createdAt?: string
  updatedAt?: string
}

/** UserLoginResponseDTO */
export interface LoginResponse {
  token: string
  roleType: string
  userInfo: UserInfo
}

/* ============================ AI 咨询 ============================ */

/** 开启会话请求体（ConsultationSessionCreateDTO） */
export interface SessionCreateForm {
  sessionTitle?: string
  initialMessage: string
}

/** 开启会话响应（StructOutPut.StreamChatSession record） */
export interface StreamChatSession {
  sessionId: string
  userHash: number
  initialMessage: string
  startTime: number
  expiryTime: number
  messageCount: number
  status: string
}

/** SSE /stream 请求体（ConsultationStreamDTO） */
export interface StreamChatPayload {
  sessionId: string
  userMessage: string
}

/**
 * SSE 流式消息协议：
 * - 普通消息为无名事件，data 是 JSON：{ code, msg, data: { content } }
 * - 结束信号为 event: done
 */
export interface SseChunkPayload {
  code: string
  msg?: string
  message?: string
  data?: {
    content?: string
  }
}

/** 会话列表项（后端返回 Map，字段来自 consultation_session + 统计） */
export interface ConsultSession {
  id: number
  sessionTitle: string
  startedAt: string
  /** 最后一条消息的时间 —— 列表按它排序，不是按 startedAt */
  lastMessageTime?: string
  messageCount?: number
  lastMessageContent?: string
  /**
   * 首条到末条消息的**跨度**（分钟），不是"聊了多久"。
   * 中间的空档也算在内 —— 详见 consultation.vue 里 formatSpan 的说明。
   */
  spanMinutes?: number
  lastEmotionAnalysis?: string | null
  lastEmotionUpdatedAt?: string | null
}

/** 咨询消息（ConsultationMessageResponseDTO） */
export interface ConsultMessage {
  id: number
  sessionId: number
  /** 1: 用户 2: AI助手 */
  senderType: number
  senderTypeDesc?: string
  /** 1: 文本 */
  messageType: number
  messageTypeDesc?: string
  content: string
  emotionTag?: string | null
  aiModel?: string | null
  createdAt: string
  contentLength?: number
}

/** 情绪分析结果（AppDataService 产出，session/emotion 接口返回） */
export interface EmotionAnalysis {
  /** 主要情绪，如 "焦虑" */
  primaryEmotion: string
  /** 情绪分数 0-100 */
  emotionScore: number
  /** 是否负面情绪 */
  isNegative: boolean
  /** 风险等级 0-3，>1 且负面情绪时前端弹风险提示 */
  riskLevel: number
  /** 给用户的建议文案 */
  suggestion: string
  /** 改进建议列表 */
  improvementSuggestions?: string[]
}

/* ============================ 知识文章 ============================ */

export interface CategoryNode {
  id: number
  categoryName: string
  sortOrder?: number
  status?: number
  children?: CategoryNode[]
}

/** knowledge_article 表（camelCase） */
export interface KnowledgeArticle {
  id: number
  title: string
  summary?: string | null
  content?: string
  coverImage?: string | null
  categoryId: number
  categoryName?: string
  authorId?: number
  authorName?: string
  tags?: string | null
  /** 0: 草稿 1: 已发布 2: 已下线 */
  status: number
  readCount?: number
  publishedAt?: string | null
  createdAt?: string
  updatedAt?: string
}

/** 文章新增/编辑表单 */
export interface ArticleForm {
  title: string
  summary?: string
  content: string
  coverImage?: string
  categoryId: number | null
  tags?: string
  status?: number
}

/* ============================ 情绪日记 ============================ */

/** emotion_diary 表（camelCase）；admin 视角附带 nickname */
export interface EmotionDiary {
  id: number
  userId?: number
  nickname?: string
  diaryDate: string
  /** 心情分数 1-10 */
  moodScore: number
  dominantEmotion?: string | null
  emotionTriggers?: string | null
  diaryContent?: string | null
  /** 睡眠质量 1-5 */
  sleepQuality?: number | null
  /** 压力等级 1-5 */
  stressLevel?: number | null
  aiEmotionAnalysis?: string | null
  createdAt?: string
  updatedAt?: string
}

/** 新增情绪日记表单 */
export interface EmotionDiaryForm {
  diaryDate: string
  moodScore: number
  dominantEmotion?: string
  emotionTriggers?: string
  diaryContent?: string
  sleepQuality?: number
  stressLevel?: number
}

/* ============================ 文件上传 ============================ */

export interface UploadResult {
  filePath?: string
  url?: string
  originalName?: string
  fileSize?: number
  [key: string]: unknown
}
