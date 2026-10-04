import type { NextFunction, Request, Response } from 'express'
import { error } from '../utils/result.js'

/**
 * 简单固定窗口限流（内存实现，重启清零；适合单体小服务）。
 * 用于保护密保问题查询 / 密保答案重置等敏感入口，防止暴力尝试与用户名枚举。
 */

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()

function consume(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  // 桶数量超过阈值时清理过期项，防止 Map 无限增长
  if (buckets.size > 10000) {
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) buckets.delete(k)
    }
  }
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  bucket.count++
  return bucket.count <= limit
}

/** 按 IP 限流：windowMs 窗口内最多 limit 次 */
function clientIp(req: Request): string {
  // trust proxy is intentionally not enabled by default; configure it at the edge
  // before relying on forwarded headers in a public deployment.
  return req.socket.remoteAddress ?? 'unknown'
}

export function rateLimitByIp(name: string, limit: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = clientIp(req)
    res.setHeader('Retry-After', Math.ceil(windowMs / 1000))
    if (!consume(`${name}:ip:${ip}`, limit, windowMs)) {
      res.status(429).json(error('429', '操作过于频繁，请稍后再试', null))
      return
    }
    next()
  }
}

export function rateLimitByKey(
  name: string,
  limit: number,
  windowMs: number,
  getKey: (req: Request) => string,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = getKey(req).trim().toLowerCase()
    res.setHeader('Retry-After', Math.ceil(windowMs / 1000))
    if (key && !consume(`${name}:key:${key}`, limit, windowMs)) {
      res.status(429).json(error('429', '操作过于频繁，请稍后再试', null))
      return
    }
    next()
  }
}

/** 清除某个限流键（成功后重置计数） */
export function resetRateLimit(name: string, key: string) {
  buckets.delete(`${name}:key:${key.trim().toLowerCase()}`)
}
