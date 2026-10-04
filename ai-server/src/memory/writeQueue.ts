/**
 * 记忆写入的串行队列（按用户）。
 *
 * **为什么需要它**：写入是 fire-and-forget 的，两轮对话挨得近就会有两个写入任务并发跑。
 * 而"归纳"那一步是「读当前认知 → 让模型判断 → 写回」，典型的读-改-写：
 *
 *     时刻1  任务A 读到当前认知 [#1 用户大三]
 *     时刻2  任务B 也读到 [#1 用户大三]           ← 同一份快照
 *     时刻3  A 判定 supersede，新建 #5，把 #1 标成「被 #5 取代」
 *     时刻4  B 也判定 supersede，新建 #6，把 #1 标成「被 #6 取代」  ← 覆盖了 #5
 *
 * 结果：#1 指向 #6，而 #5 **成了没人引用的孤儿**，演化链直接断掉 ——
 * 而"从 X 变成 Y"这条链正是心理咨询里最值钱的素材。
 *
 * 按 userId 串行化之后，第二个任务会等第一个写完再读快照，就不会撞上同一个起点。
 *
 * 实现用"尾链"而不是队列数组：每个新任务挂到上一条的尾巴上，
 * 天然先进先出，也不用维护队列的增删。
 * （aiService 里的 acquireConversationLock 是同一个套路，只是它按会话分组。）
 */
const writeTails = new Map<number, Promise<void>>()

/**
 * 最多等前一个任务多久。
 *
 * 正常情况下单个写入几十秒内一定结束（捕获 15s、归纳 20s×2 次重试都有超时），
 * 但这个上限是防**永久挂起**的 —— 比如数据库连接卡死、连接池耗尽。
 * 那种情况下后面的写入不该跟着无限期停摆。
 *
 * 超过就自己开跑，明知可能和前面并发（会撞上 writeQueue 本来要解决的覆盖问题），
 * 也总比整条链堵死强：**并发是可恢复的，堵死不是。**
 */
const MAX_WAIT_MS = 60_000

/**
 * 把一次记忆写入排进该用户的队列，返回这次任务本身的 Promise。
 *
 * 返回值是给调用方用的（想 await 就 await，不想就 fire-and-forget）；
 * 队列内部只关心"上一个跑完了没"，成功失败都算跑完 ——
 * 一次归纳失败不该把后面所有的写入都堵死。
 *
 * @param maxWaitMs 仅供测试注入更短的等待上限
 */
export function queuedMemoryWrite<T>(
  userId: number,
  task: () => Promise<T>,
  maxWaitMs = MAX_WAIT_MS,
): Promise<T> {
  const previous = writeTails.get(userId) ?? Promise.resolve()

  // 前一个无论成功还是失败，都算"过去了"，不该把异常传染给下一个任务
  const settled = previous.then(
    () => undefined,
    () => undefined,
  )

  // 这里**不用 unref()**：服务端本来就有常驻句柄（监听端口），
  // 不需要靠 unref 让进程能退出；反而在测试环境里，unref 过的定时器
  // 会让"只剩它一个"的事件循环提前空转结束，行为很难理解。
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs))

  const current = Promise.race([settled, timeout]).then(() => task())

  // 链尾只表示"排到哪儿了"，不关心结果，所以把异常吞掉，避免未处理的 rejection
  const tail = current.then(
    () => undefined,
    () => undefined,
  )
  writeTails.set(userId, tail)

  // 跑完就把自己从 Map 里摘掉 —— 但只在"自己还是链尾"的时候摘。
  // 如果后面已经又排了新任务，链尾已经不是自己了，这时候删会把它的排队信息弄丢。
  // （不摘的话这个 Map 会随着用户数一直涨，是个不起眼但真实的泄漏。）
  void tail.then(() => {
    if (writeTails.get(userId) === tail) writeTails.delete(userId)
  })

  return current
}

/** 仅供测试：当前有多少个用户在排队 */
export function pendingWriteUsers(): number {
  return writeTails.size
}
