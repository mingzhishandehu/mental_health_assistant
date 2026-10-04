import { Router } from 'express'
import { h } from '../middleware/errorHandler.js'
import { currentUserId } from '../middleware/auth.js'
import { rateLimitByIp, rateLimitByKey } from '../middleware/rateLimit.js'
import * as userService from '../services/userService.js'
import { ok } from '../utils/result.js'

const router = Router()

router.post('/login', rateLimitByIp('login', 20, 10 * 60_000), h(async (req, res) => {
  res.json(ok(await userService.login(req.body)))
}))

router.post('/add', rateLimitByIp('register', 10, 10 * 60_000), h(async (req, res) => {
  res.json(ok(await userService.register(req.body)))
}))

router.post('/logout', h(async (_req, res) => {
  res.json(ok())
}))

/* 找回密码：第一步获取密保问题（公开，按 IP 限流防用户名枚举） */
router.get(
  '/security-question',
  rateLimitByIp('secq', 30, 60_000),
  rateLimitByKey('secq', 10, 10 * 60_000, (req) => String(req.query.username || '')),
  h(async (req, res) => {
    res.json(ok(await userService.getSecurityQuestion(String(req.query.username || ''))))
  }),
)

/* 找回密码：第二步校验答案并重置密码（公开，按 IP 和账号双重限流） */
router.post(
  '/reset-password',
  rateLimitByIp('resetpw', 10, 10 * 60_000),
  rateLimitByKey('resetpw', 5, 15 * 60_000, (req) => String(req.body?.username || '')),
  h(async (req, res) => {
    res.json(ok(await userService.resetPasswordByAnswer(req.body)))
  }),
)

/**
 * 修改自己的昵称。
 *
 * 注意这里取的是 `currentUserId(req)` —— **不是从 body 里读 userId**。
 * 这是关键：参数由服务端从令牌里取，调用方无法指定"我要改谁的昵称"，
 * 所以这个接口天然只能改自己。
 * （对比：如果写成 `body.userId`，那就等于给所有人开了改别人名字的后门。）
 */
router.put('/nickname', h(async (req, res) => {
  const { nickname } = req.body as { nickname?: string }
  const saved = await userService.updateNickname(currentUserId(req), nickname ?? '')
  res.json(ok({ nickname: saved }))
}))

router.get('/current', h(async (req, res) => {
  res.json(ok(await userService.getUserById(currentUserId(req))))
}))

export default router
