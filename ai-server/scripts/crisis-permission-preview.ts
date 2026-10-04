/**
 * 验证管理员分级：谁能看到用户的倾诉内容。
 *
 * 权限写错了就是安全事故，所以**必须真的跑一遍**，不能只看代码。
 *
 * 场景：库里有一个真实用户（假设是 id=1 的 admin 自己创建的会话），
 * 我们模拟三种身份去访问这个会话的**消息内容**，看谁能过。
 *
 * 跑法：npx tsx scripts/crisis-permission-preview.ts
 */
import type { Request } from 'express'
import { pool } from '../src/db.js'
// 用 sessionMessages 而不是 ensureSessionAccess 来做验证 ——
// 后者是内部函数、没有导出，而**不该为了测试去扩大生产代码的导出面**。
// sessionMessages 第一句就是 ensureSessionAccess，行为完全等价：
// 权限不过就抛，过了才真的查消息。
import { sessionMessages } from '../src/services/dataService.js'

/** 造一个假的 req。只需要 user 和 isSuperAdmin —— 正是中间件会挂上去的那两个字段 */
function fakeReq(userId: number, roleType: number, isSuperAdmin: boolean): Request {
  return {
    user: { userId, username: `用户${userId}`, roleType },
    isSuperAdmin,
  } as unknown as Request
}

try {
  // 找一个「不属于我们测试身份」的真实会话
  const [sessions] = await pool.query(
    'SELECT id, user_id AS userId, session_title AS title FROM consultation_session ORDER BY id LIMIT 5',
  )
  const list = sessions as Array<{ id: number; userId: number; title: string }>

  if (list.length === 0) {
    console.log('库里没有任何会话，无法验证。先随便聊一句再来。')
    process.exit(0)
  }

  const target = list[0]
  console.log(`目标会话：#${target.id}（归属用户 #${target.userId}）\n`)

  const cases = [
    {
      who: '最高管理员（超管）',
      req: fakeReq(9001, 2, true),
      expect: '允许',
      why: '超管本来就该能看任意会话',
    },
    {
      who: '普通管理员（不是超管）',
      req: fakeReq(9002, 2, false),
      expect: '拒绝',
      why: '★ 本次改造的核心：以前这里会放行，等于管理员能看所有人的倾诉全文',
    },
    {
      who: '会话的主人（普通用户）',
      req: fakeReq(target.userId, 1, false),
      expect: '允许',
      why: '自己的会话当然能看',
    },
    {
      who: '另一个普通用户',
      req: fakeReq(8888, 1, false),
      expect: '拒绝',
      why: '不能看别人的',
    },
  ]

  let failed = 0
  for (const item of cases) {
    let actual = '允许'
    let detail = ''
    try {
      await sessionMessages(item.req, target.id)
    } catch (error) {
      actual = '拒绝'
      detail = error instanceof Error ? error.message : String(error)
    }

    const pass = actual === item.expect
    if (!pass) failed++
    console.log(`  ${pass ? 'OK  ' : 'FAIL'} ${item.who.padEnd(22)} 实际=${actual.padEnd(4)} 预期=${item.expect}`)
    console.log(`         ${item.why}`)
    if (detail) console.log(`         （拒绝理由：${detail}）`)
  }

  console.log(
    failed === 0
      ? '\n全部符合预期 —— 普通管理员确实拿不到聊天内容。'
      : `\n${failed} 条不符合预期，权限有问题！`,
  )
} finally {
  await pool.end()
}
