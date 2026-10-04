import jwt from 'jsonwebtoken'
import type { Request } from 'express'
import { config } from '../config.js'

export interface TokenPayload {
  userId: number
  username: string
  /** 1: 普通用户 2: 管理员 */
  roleType: number
}

/** 生成 token（claims 与 Java 版一致：userId / username / roleType + iss + exp） */
export function generateToken(payload: TokenPayload): string {
  return jwt.sign(payload, config.jwt.secret, {
    issuer: config.jwt.issuer,
    expiresIn: Math.floor(config.jwt.expiration / 1000),
  })
}

/** 校验 token，失败抛错 */
export function verifyToken(token: string): TokenPayload {
  const decoded = jwt.verify(token, config.jwt.secret, {
    issuer: config.jwt.issuer,
  }) as jwt.JwtPayload
  const roleType = typeof decoded.roleType === 'string' ? Number(decoded.roleType) : decoded.roleType
  return { userId: Number(decoded.userId), username: String(decoded.username), roleType }
}

/** 从请求头提取 token（兼容裸 token 头，与 Java 版一致） */
export function extractToken(req: Request): string | null {
  let raw = req.headers[config.jwt.header] as string | undefined
  if (!raw) raw = req.headers['token'] as string | undefined
  if (!raw) return null
  if (config.jwt.tokenPrefix && raw.startsWith(config.jwt.tokenPrefix)) {
    return raw.slice(config.jwt.tokenPrefix.length).trim()
  }
  return raw.trim()
}
