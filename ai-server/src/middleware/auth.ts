import type { NextFunction, Request, Response } from 'express'
import { queryOne } from '../db.js'
import { error, ResultCode, BusinessError } from '../utils/result.js'
import { extractToken, verifyToken, type TokenPayload } from '../utils/jwt.js'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: TokenPayload
      /**
       * 是否最高管理员。**在中间件里查库实时判断，不放进 JWT** ——
       * 权限变更（比如撤掉某人的超管）必须立即生效，
       * 塞进令牌里的话，得等对方重新登录才生效，中间那段窗口就是失控的。
       */
      isSuperAdmin?: boolean
    }
  }
}

/**
 * 公开路径规则（等价 Java SecurityConfig.isPublicPATH）：
 * - POST /api/user/login、/api/user/add
 * - GET  /api/test、/api/health/live、/api/health/ready、/api/knowledge/category/tree、/api/knowledge/article/page、
 *        /api/knowledge/article/:id、/uploads/**
 * 注意：公开 GET 允许携带 token（管理员可借此看到草稿）。
 */
function isPublicPath(method: string, path: string): boolean {
  const m = method.toUpperCase()
  if (m === 'OPTIONS') return true
  if (path === '/api/user/login' || path === '/api/user/add' || path === '/api/user/reset-password') return m === 'POST'
  if (path === '/api/user/security-question') return m === 'GET'
  if (path === '/api/test' || path === '/api/health/live' || path === '/api/health/ready') return m === 'GET'
  if (m !== 'GET') return false
  return (
    path === '/api/knowledge/category/tree' ||
    path === '/api/knowledge/article/page' ||
    /^\/api\/knowledge\/article\/[^/]+$/.test(path) ||
    path.startsWith('/uploads/')
  )
}

function writeError(res: Response, rc: { code: string; msg: string }, status: number) {
  res.status(status).json(error(rc.code, rc.msg, null))
}

/** JWT 鉴权中间件（等价 Java JwtAuthticationFilter） */
export async function authMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'OPTIONS') return next()
  const token = extractToken(req)

  if (token) {
    let payload: TokenPayload
    try {
      payload = verifyToken(token)
    } catch {
      // 公开路径容忍失效 token，按匿名访问（避免带旧 token 打开公开页被踢回登录页）
      if (isPublicPath(req.method, req.path)) return next()
      return writeError(res, ResultCode.TOKEN_INVALID, 401)
    }
    if (!payload.userId || !payload.username || payload.roleType == null) {
      if (isPublicPath(req.method, req.path)) return next()
      return writeError(res, ResultCode.TOKEN_INVALID, 401)
    }
    // 校验用户状态（0 禁用 / 1 正常）；用户已不存在按未认证处理（401），
    // 以便前端拦截器清除本地失效 token 并引导重新登录
    const user = await queryOne<{ status: number }>('SELECT status FROM `user` WHERE id = ?', [payload.userId])
    if (!user) {
      if (isPublicPath(req.method, req.path)) return next()
      return writeError(res, ResultCode.ACCESS_UNAUTHORIZED, 401)
    }
    if (user.status !== 1) {
      if (isPublicPath(req.method, req.path)) return next()
      return writeError(res, ResultCode.TOKEN_ACCESS_FORBIDDEN, 403)
    }
    req.user = payload
    // 只有管理员才需要判断是不是超管，普通用户不必多这一次查询
    if (payload.roleType === 2) {
      const admin = await queryOne<{ is_super_admin: number | null }>(
        'SELECT is_super_admin FROM `user` WHERE id = ?',
        [payload.userId],
      )
      req.isSuperAdmin = Number(admin?.is_super_admin) === 1
    }
    return next()
  }

  if (isPublicPath(req.method, req.path)) return next()
  return writeError(res, ResultCode.ACCESS_UNAUTHORIZED, 401)
}

/* ---------------- AuthContext 等价工具 ---------------- */

export function currentUserId(req: Request): number {
  if (!req.user) {
    throw new BusinessError(ResultCode.ACCESS_UNAUTHORIZED.msg, ResultCode.ACCESS_UNAUTHORIZED.code)
  }
  return req.user.userId
}

export function isAdmin(req: Request): boolean {
  return req.user?.roleType === 2
}

export function requireAdmin(req: Request): void {
  if (!isAdmin(req)) {
    throw new BusinessError(ResultCode.TOKEN_ACCESS_FORBIDDEN.msg, ResultCode.TOKEN_ACCESS_FORBIDDEN.code)
  }
}

/**
 * 是否最高管理员（学校只有一个人是这一级）。
 *
 * 和 isAdmin 的区别，在**能不能看用户的倾诉内容**上：
 *   普通管理员 —— 只能看情绪、统计等聚合数据；发生高危预警时，通过预警看到触发那一段对话
 *   最高管理员 —— 可以查看任意会话的全文
 *
 * 这是刻意设计的**分级**：倾诉内容是心理场景里最高敏感级别的数据，
 * 不该因为"他是管理员"就默认可见。
 */
export function isSuperAdmin(req: Request): boolean {
  return req.isSuperAdmin === true
}

export function requireSuperAdmin(req: Request): void {
  if (!isSuperAdmin(req)) {
    throw new BusinessError(
      '该操作需要最高管理员权限',
      ResultCode.TOKEN_ACCESS_FORBIDDEN.code,
    )
  }
}
