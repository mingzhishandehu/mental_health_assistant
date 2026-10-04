import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { config } from './config.js'
import { authMiddleware } from './middleware/auth.js'
import { errorHandler, h } from './middleware/errorHandler.js'
import { execute, pool, scalar } from './db.js'
import { error, ok } from './utils/result.js'
import bcrypt from 'bcryptjs'

import userRouter from './routes/user.js'
import knowledgeRouter from './routes/knowledge.js'
import knowledgeDocumentRouter from './routes/knowledgeDocument.js'
import crisisRouter from './routes/crisis.js'
import { maintainAllUsers } from './memory/maintain.js'
import emotionDiaryRouter from './routes/emotionDiary.js'
import psychologicalChatRouter from './routes/psychologicalChat.js'
import analyticsRouter from './routes/analytics.js'
import fileRouter from './routes/file.js'

const app = express()

app.disable('x-powered-by')
app.use(helmet({ contentSecurityPolicy: false }))
app.use(cors({
  origin: config.corsOrigins,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Origin', 'X-Requested-With'],
  credentials: false,
}))
app.use(express.json({ limit: '5mb' }))

// JWT 鉴权（公开路径在中间件内部放行）
app.use(authMiddleware)

// 静态资源（上传的图片）
app.use('/uploads', express.static(config.uploadDir))

// 存活探针不依赖数据库，供负载均衡器判断进程是否还活着。
app.get('/api/health/live', (_req, res) => {
  res.json(ok({ service: 'ai-server', status: 'ok', time: new Date().toISOString() }))
})

// 就绪探针会访问数据库，供容器编排系统判断实例是否可以接收流量。
app.get('/api/health/ready', h(async (_req, res) => {
  try {
    await scalar('SELECT 1')
    res.json(ok({ service: 'ai-server', status: 'ready', time: new Date().toISOString() }))
  } catch {
    res.status(503).json(error('503', '服务尚未就绪', null))
  }
}))

// 兼容旧部署脚本；新部署请使用 /api/health/live 或 /api/health/ready。
app.get('/api/test', (_req, res) => {
  res.json(ok({ service: 'ai-server', status: 'ok', time: new Date().toISOString() }))
})

app.use('/api/user', userRouter)
app.use('/api/knowledge', knowledgeRouter)
// 上传的知识文档单独一个前缀：它和 /api/knowledge/article 是完全不同的资源
app.use('/api/knowledge-document', knowledgeDocumentRouter)
app.use('/api/emotion-diary', emotionDiaryRouter)
app.use('/api/psychological-chat', psychologicalChatRouter)
app.use('/api/data-analytics', analyticsRouter)
app.use('/api/file', fileRouter)
app.use('/api/crisis', crisisRouter)

app.use(errorHandler)

/** 初始管理员（等价 Java AdminInitializer）：库里没有任何管理员时创建 */
async function ensureAdmin() {
  if (!config.admin.init) return
  if (!config.admin.password || config.admin.password === 'admin123456' || config.admin.password.length < 12) {
    console.warn('[init] ADMIN_PASSWORD 未配置为至少12位的非默认密码，跳过初始管理员创建')
    return
  }
  const adminCount = Number(await scalar('SELECT COUNT(*) FROM `user` WHERE user_type = 2'))
  if (adminCount > 0) return
  const nameCount = Number(await scalar('SELECT COUNT(*) FROM `user` WHERE username = ?', [config.admin.username]))
  if (nameCount > 0) return
  await execute(
    'INSERT INTO `user`(username, email, password, nickname, user_type, status) VALUES(?,?,?,?,2,1)',
    [config.admin.username, `${config.admin.username}@local.test`, bcrypt.hashSync(config.admin.password, 10), '系统管理员'],
  )
  console.log(`[init] 已创建初始管理员: ${config.admin.username}`)
}

/**
 * 记忆维护定时任务：每天跑一次，把长期没被用到的记忆归档。
 *
 * 为什么必须有个触发机制：不跑维护，记忆库只会单向膨胀 ——
 * 三年前的一次失眠会和今天的困扰排在一起被注入，越积越噪。
 * 归档是**可逆的**（只是移出活跃集合，内容和时间线全都留着），所以可以放心定期跑。
 *
 * 这是进程内定时器，多实例部署时每个实例都会跑一遍；
 * 因为归档幂等（已归档的会跳过），重复执行不会出错，只是白跑几次。
 */
function startMemoryMaintenance() {
  const run = () => {
    void maintainAllUsers()
      .then((report) => {
        if (report.archived > 0) {
          console.log(`[memory] 维护完成：${report.users} 位用户共归档 ${report.archived} 条记忆`)
        }
      })
      .catch((error) => {
        console.warn(
          `[memory] 维护失败: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
  }

  // 启动后先跑一次：进程可能是隔了很久才重启的，先清一轮
  setTimeout(run, 30 * 1000)
  setInterval(run, 24 * 60 * 60 * 1000)
  console.log('[memory] 记忆维护已启用（每 24 小时一次）')
}

let httpServer: ReturnType<typeof app.listen> | undefined

async function startServer() {
  try {
    await scalar('SELECT 1')
    await ensureAdmin()
    httpServer = app.listen(config.port, () => {
      console.log(`[ai-server] listening on http://0.0.0.0:${config.port}`)
    })
    console.log(`[ai-server] AI 模式: ${config.ai.enabled && config.ai.apiKey ? `真实模型 (${config.ai.model})` : '演示模式（模拟回复）'}`)
    console.log(`[ai-server] RAG: ${config.rag.enabled ? '开' : '关'} | 长期记忆: ${config.memory.enabled ? '开' : '关'}`)
    if (config.memory.enabled) startMemoryMaintenance()
  } catch (err) {
    console.error('[init] 初始化失败，服务不会接收流量（请确认配置与 MySQL）:', err)
    await pool.end().catch(() => undefined)
    process.exit(1)
  }
}

async function shutdown(signal: string) {
  console.log(`[ai-server] 收到 ${signal}，开始优雅停机`)
  await Promise.race([
    new Promise<void>((resolve) => {
      if (!httpServer) return resolve()
      httpServer.close(() => resolve())
    }),
    new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
  ])
  await pool.end()
  process.exit(0)
}

process.once('SIGTERM', () => void shutdown('SIGTERM'))
process.once('SIGINT', () => void shutdown('SIGINT'))

void startServer()
