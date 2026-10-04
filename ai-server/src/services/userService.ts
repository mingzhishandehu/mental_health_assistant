import bcrypt from 'bcryptjs'
import { execute, queryOne, scalar } from '../db.js'
import { generateToken } from '../utils/jwt.js'
import { BusinessError } from '../utils/result.js'

interface UserRow {
  id: number
  username: string
  email: string
  password: string
  nickname: string | null
  phone: string | null
  avatar: string | null
  gender: number | null
  birthday: string | null
  user_type: number
  status: number
  security_question: string | null
  security_answer: string | null
  created_at: string
  updated_at: string
}

export interface LoginCommand {
  username: string
  password: string
}

export interface RegisterCommand {
  username: string
  email: string
  nickname?: string
  phone?: string
  password: string
  confirmPassword: string
  gender?: number
  birthday?: string
  securityQuestion: string
  securityAnswer: string
}

export interface ResetPasswordCommand {
  username: string
  securityAnswer: string
  newPassword: string
  confirmPassword: string
}

function genderDisplayName(gender: number | null): string {
  if (gender === 1) return '男'
  if (gender === 2) return '女'
  return '未知'
}

/** 等价 Java UserConvert.entityToDetailResponse */
export function toUserDetail(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    nickname: u.nickname,
    avatar: u.avatar,
    phone: u.phone,
    gender: u.gender,
    genderDisplayName: genderDisplayName(u.gender),
    birthday: u.birthday,
    userType: u.user_type,
    userTypeDisplayName: u.user_type === 2 ? '管理员' : '普通用户',
    status: u.status,
    statusDisplayName: u.status === 1 ? '正常' : '禁用',
    displayName: u.nickname && u.nickname.trim() ? u.nickname : u.username,
    createdAt: u.created_at,
    updatedAt: u.updated_at,
  }
}

export async function login(cmd: LoginCommand) {
  const name = cmd.username?.trim()
  const invalidCredentials = () => new BusinessError('用户名或密码错误')
  if (!name || !cmd.password?.trim()) {
    throw new BusinessError('用户名或密码不能为空', '400')
  }
  const user = await queryOne<UserRow>(
    'SELECT * FROM `user` WHERE username = ? OR email = ? LIMIT 1',
    [name, name],
  )
  if (!user) {
    throw invalidCredentials()
  }
  if (!bcrypt.compareSync(cmd.password.trim(), user.password)) {
    throw invalidCredentials()
  }
  if (user.status !== 1) throw invalidCredentials()

  const token = generateToken({ userId: user.id, username: user.username, roleType: user.user_type })
  const userInfo = toUserDetail(user)
  return { token, roleType: String(userInfo.userType), userInfo }
}

export async function register(cmd: RegisterCommand) {
  if (!cmd.username || !cmd.email || !cmd.password) {
    throw new BusinessError('用户名、邮箱和密码不能为空', '400')
  }
  // 长度/格式防御：避免超长输入直达数据库层触发 500
  if (cmd.username.length > 50) throw new BusinessError('用户名长度不能超过50位', '400')
  if (cmd.email.length > 100) throw new BusinessError('邮箱长度不能超过100位', '400')
  if (cmd.password.length > 64) throw new BusinessError('密码长度不能超过64位', '400')
  if (cmd.password.length < 8) throw new BusinessError('密码长度不能少于8位', '400')
  if (cmd.password !== cmd.confirmPassword) throw new BusinessError('两次输入密码不一致')
  if (!cmd.securityQuestion?.trim() || !cmd.securityAnswer?.trim()) {
    throw new BusinessError('请设置密保问题和答案（用于找回密码）', '400')
  }
  if (cmd.securityQuestion.trim().length > 200) throw new BusinessError('密保问题不能超过200字', '400')
  if (cmd.securityAnswer.trim().length > 100) throw new BusinessError('密保答案不能超过100字', '400')
  if ((await scalar('SELECT COUNT(*) FROM `user` WHERE username = ?', [cmd.username])) > 0) {
    throw new BusinessError('用户名已存在')
  }
  if ((await scalar('SELECT COUNT(*) FROM `user` WHERE email = ?', [cmd.email])) > 0) {
    throw new BusinessError('邮箱已存在')
  }
  // 公开注册只能创建普通用户（userType=1, status=1）
  const encoded = bcrypt.hashSync(cmd.password.trim(), 10)
  const answerHash = bcrypt.hashSync(cmd.securityAnswer.trim().toLowerCase(), 10)
  const { insertId } = await execute(
    'INSERT INTO `user`(username, email, password, nickname, phone, gender, birthday, user_type, status, security_question, security_answer, created_at, updated_at) VALUES(?,?,?,?,?,?,?,1,1,?,?,NOW(),NOW())',
    [cmd.username, cmd.email, encoded, cmd.nickname || null, cmd.phone || null, cmd.gender ?? null, cmd.birthday || null, cmd.securityQuestion.trim(), answerHash],
  )
  const user = await queryOne<UserRow>('SELECT * FROM `user` WHERE id = ?', [insertId])
  return toUserDetail(user!)
}

export async function getUserById(userId: number) {
  const user = await queryOne<UserRow>('SELECT * FROM `user` WHERE id = ?', [userId])
  if (!user) throw new BusinessError('用户不存在')
  return toUserDetail(user)
}

/** 找回密码第一步：根据用户名/邮箱返回密保问题 */
export async function getSecurityQuestion(username: string) {
  const canonicalName = username?.trim().toLowerCase()
  if (!canonicalName) throw new BusinessError('请输入用户名或邮箱', '400')
  const user = await queryOne<UserRow>(
    'SELECT * FROM `user` WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1',
    [canonicalName, canonicalName],
  )
  if (!user || user.status !== 1 || !user.security_question) {
    throw new BusinessError('账户信息不可用于自助找回密码')
  }
  return { username: user.username, securityQuestion: user.security_question }
}

/** 密保答案错误锁定：同一账户连续错 5 次，锁定 15 分钟（防暴力猜测） */
const RESET_FAIL_LOCK = 5
const RESET_LOCK_MS = 15 * 60 * 1000
const resetFails = new Map<number, { count: number; lockUntil: number }>()

function checkResetLock(userId: number) {
  const rec = resetFails.get(userId)
  if (rec && rec.lockUntil > Date.now()) {
    const mins = Math.ceil((rec.lockUntil - Date.now()) / 60000)
    throw new BusinessError(`密保答案错误次数过多，请 ${mins} 分钟后再试`)
  }
}

function recordResetFail(userId: number) {
  const rec = resetFails.get(userId) ?? { count: 0, lockUntil: 0 }
  rec.count++
  if (rec.count >= RESET_FAIL_LOCK) {
    rec.lockUntil = Date.now() + RESET_LOCK_MS
    rec.count = 0
  }
  resetFails.set(userId, rec)
}

/** 找回密码第二步：校验密保答案并重置密码 */
export async function resetPasswordByAnswer(cmd: ResetPasswordCommand) {
  if (!cmd.username?.trim() || !cmd.securityAnswer?.trim() || !cmd.newPassword?.trim()) {
    throw new BusinessError('用户名、密保答案和新密码不能为空', '400')
  }
  if (cmd.securityAnswer.trim().length > 100) throw new BusinessError('密保答案不能超过100字', '400')
  if (cmd.newPassword !== cmd.confirmPassword) throw new BusinessError('两次输入密码不一致')
  if (cmd.newPassword.length < 8) throw new BusinessError('新密码长度不能少于8位', '400')
  if (cmd.newPassword.length > 64) throw new BusinessError('新密码长度不能超过64位', '400')

  const canonicalName = cmd.username.trim().toLowerCase()
  const user = await queryOne<UserRow>(
    'SELECT * FROM `user` WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1',
    [canonicalName, canonicalName],
  )
  if (!user || user.status !== 1 || !user.security_question || !user.security_answer) {
    throw new BusinessError('账户信息不可用于自助找回密码')
  }
  checkResetLock(user.id)
  if (!bcrypt.compareSync(cmd.securityAnswer.trim().toLowerCase(), user.security_answer)) {
    recordResetFail(user.id)
    throw new BusinessError('密保答案不正确')
  }
  resetFails.delete(user.id)
  await execute('UPDATE `user` SET password = ?, updated_at = NOW() WHERE id = ?', [
    bcrypt.hashSync(cmd.newPassword.trim(), 10), user.id,
  ])
  return { username: user.username }
}

/** 昵称长度上限 —— 前端也按这个校验，两边一致 */
export const MAX_NICKNAME_LENGTH = 20

/**
 * 修改自己的昵称。
 *
 * ## 为什么昵称能改，用户名不能
 * `username` 是登录凭据的一部分，也是会话归属、密保找回等一串逻辑的标识来源 ——
 * 改它等于换了个账号，会牵动一堆已有引用，还要和"用户名唯一"的约束打架。
 * 而 `nickname` 纯粹是**展示名**，改它没有副作用。
 *
 * 用户的这个需求在这个场景里尤其合理：
 * 一个人可能不想在一个显示自己真名的地方谈心理状态。
 *
 * ## 为什么只能改自己的
 * 签名里只有 `userId`，没有"操作者" —— 调用方传进来的就是当前登录用户的 id，
 * 所以**不存在"改别人昵称"的入口**。
 * 想加那种能力需要显式设计（谁有权改、要不要留痕），不该顺手放开。
 */
export async function updateNickname(userId: number, nickname: string): Promise<string> {
  const clean = String(nickname ?? '').trim()
  if (!clean) throw new BusinessError('昵称不能为空')
  if (clean.length > MAX_NICKNAME_LENGTH) {
    throw new BusinessError(`昵称最多 ${MAX_NICKNAME_LENGTH} 个字`)
  }

  await execute('UPDATE `user` SET nickname = ?, updated_at = NOW() WHERE id = ?', [clean, userId])
  return clean
}
