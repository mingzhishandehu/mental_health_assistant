import test from 'node:test'
import assert from 'node:assert/strict'
import { pendingWriteUsers, queuedMemoryWrite } from '../src/memory/writeQueue.js'

/**
 * 记忆写入队列的回归测试。
 *
 * 这是并发里最容易写错、也最难看出来的地方 ——
 * 队列失效时程序不会报错，只会安静地把演化链写坏，
 * 所以必须用确定性的顺序断言把它锁住。
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('同一个用户的任务严格串行', async () => {
  const order: string[] = []

  await Promise.all([
    queuedMemoryWrite(1, async () => {
      order.push('A-开始')
      await sleep(40)
      order.push('A-结束')
    }),
    queuedMemoryWrite(1, async () => {
      order.push('B-开始')
      await sleep(5)
      order.push('B-结束')
    }),
  ])

  // B 比 A 短得多：如果不串行，B 会先跑完
  assert.deepEqual(order, ['A-开始', 'A-结束', 'B-开始', 'B-结束'])
})

test('不同用户之间互不阻塞', async () => {
  const order: string[] = []

  await Promise.all([
    queuedMemoryWrite(1, async () => {
      order.push('用户1-开始')
      await sleep(40)
      order.push('用户1-结束')
    }),
    queuedMemoryWrite(2, async () => {
      order.push('用户2-开始')
      await sleep(5)
      order.push('用户2-结束')
    }),
  ])

  // 串行是按用户分组的、不是全局的 —— 用户2 不该等用户1
  assert.ok(
    order.indexOf('用户2-结束') < order.indexOf('用户1-结束'),
    `用户2 不该等用户1，实际顺序：${order.join(' → ')}`,
  )
})

test('前一个任务失败，不会堵死后面排队的', async () => {
  const order: string[] = []

  const results = await Promise.allSettled([
    queuedMemoryWrite(3, async () => {
      order.push('会失败')
      throw new Error('模拟归纳失败')
    }),
    queuedMemoryWrite(3, async () => {
      order.push('仍然要跑')
    }),
  ])

  // 失败照实抛给调用方（它要能记日志），但不该影响后面排队的人
  assert.equal(results[0].status, 'rejected')
  assert.equal(results[1].status, 'fulfilled')
  assert.deepEqual(order, ['会失败', '仍然要跑'])
})

test('返回值透传：想 await 就能 await', async () => {
  assert.equal(await queuedMemoryWrite(4, async () => 42), 42)
})

test('前一个永久挂起时，后面的等够了就自己开跑（不会堵死）', async () => {
  const order: string[] = []

  // 一个挂住不动的任务，模拟数据库连接卡死。
  // 留个"放行"的开关：测试末尾要把它解开，否则这个 Promise 会一直悬着，
  // 测试进程会以 "Promise resolution is still pending" 报错退出。
  let releaseStuck!: () => void
  const stuck = queuedMemoryWrite(5, () => new Promise<void>((resolve) => { releaseStuck = resolve }))

  const startedAt = Date.now()
  await queuedMemoryWrite(
    5,
    async () => {
      order.push('自己开跑')
    },
    50, // 测试里用 50ms 代替 60s
  )
  const waited = Date.now() - startedAt

  assert.deepEqual(order, ['自己开跑'])
  assert.ok(waited >= 40, `应该确实等过一段时间，实际 ${waited}ms`)
  // 关键：整条链没有被前面那个挂死的任务永久堵住

  releaseStuck()
  await stuck
})

test('跑完之后不留人在队列里（不泄漏）', async () => {
  const before = pendingWriteUsers()
  await queuedMemoryWrite(6, async () => {})

  // 清理挂在链尾的 then 上，给它几个微任务/宏任务的机会
  for (let i = 0; i < 20 && pendingWriteUsers() > before; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }

  assert.equal(pendingWriteUsers(), before)
})
