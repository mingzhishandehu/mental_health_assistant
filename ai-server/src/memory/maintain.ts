import { execute, query } from '../db.js'
import { MAX_BELIEFS, listActiveBeliefs, listForMaintenance } from './store.js'
import type { MemoryTrack, UserMemoryRow } from './types.js'

/**
 * 维护：让记忆随时间自然退场。
 *
 * 先说清一个容易做错的地方：**降权不改 `score` 字段**。
 * score 是捕获那一刻对"这有多重要"的判断，属于事实，不该被时间篡改；
 * 而衰减表达的是"此刻该怎么看它"，随时间变化、而且可逆（又被用到了分数就回来）。
 * 两者必须分开 —— 否则一次维护跑完，所有历史记忆的重要性都被改写了，
 * 再也说不清当初为什么给这个分，也没法区分"本来就不重要"和"被时间冲淡了"。
 *
 * 两条轨道的衰减速度差很远，这也是有意的：
 *   episodic（事件）—— 半衰期 60 天。"上周失眠"过三个月就只是历史了
 *   semantic（认知）—— 半衰期 365 天。"用户大三"过一年还是真的
 * 用同一个速度，要么事件信息残留太久，要么认知被无谓地冲淡。
 */

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 半衰期（天）。`null` 表示**不随时间衰减**。
 *
 *   episodic（事件）—— 60 天。"上周失眠"过三个月就只是历史了
 *   semantic（认知）—— **不衰减**
 *
 * 第二条是被一个很好的质疑改出来的：像"家里人身体不好"这种只说了一次、
 * 之后再没提过的信息，按时间衰减会在两年后被归档、从注入里彻底消失 ——
 * 可它恰恰是最不该消失的那一类。而且它是**安静地消失**的，不会报任何错。
 *
 * 想下去发现，认知轨本来就不该衰减：
 *   事件是"发生过什么"，时间越久越远，衰减合理；
 *   认知是"这个人是什么样子的"，**不会因为没被提起就变得不成立**。
 * 真过时了怎么办？有 supersede —— 用户说了新情况就把旧的取代掉。
 * 靠 supersede 淘汰才是对的，靠时间把它冲淡到某个阈值以下只是碰运气。
 */
const HALF_LIFE_DAYS: Record<MemoryTrack, number | null> = {
  episodic: 60,
  semantic: null,
}

/**
 * 衰减下限：再久也不低于原分的这个比例（**只对事件轨生效**）。
 *
 * 没有下限的话，一条两年前的事件有效分会趋近 0，等于被时间判了死刑 ——
 * 但"两年前她母亲生病"这件事可能至今仍相关。
 * 衰减的作用是**排序时往后放**，不是让它消失。
 */
const DECAY_FLOOR = 0.3

/** 有效分低于这个值、并且闲置够久，才会被归档 */
const ARCHIVE_SCORE = 0.25
/** 且至少闲置这么多天 */
const ARCHIVE_IDLE_DAYS = 90

/**
 * 一条记忆在当前时刻的**有效分**（0~1），排序和归档判断都用它。
 *
 * 组成：原始重要性 + 被引用过的次数加成 + 被提起过的次数加成，再乘以时间衰减。
 * 两个加成各封顶 5 次 —— 再多的重复也不该无限加权，否则一件事被反复念叨就会挤掉所有别的。
 */
export function effectiveScore(memory: UserMemoryRow, now: Date = new Date()): number {
  const base =
    memory.score +
    Math.min(memory.useCount, 5) * 0.02 +
    Math.min(Math.max(memory.mentionCount - 1, 0), 5) * 0.02

  const halfLife = HALF_LIFE_DAYS[memory.track]
  // 认知轨不做时间衰减 —— 原分加上引用/提及的加成，有多少算多少
  if (halfLife === null) return Math.min(1, Number(base.toFixed(4)))

  const decay = Math.max(DECAY_FLOOR, 0.5 ** (idleDays(memory, now) / halfLife))
  return Math.min(1, Number((base * decay).toFixed(4)))
}

/** 距最后一次被用到（从没用过就按入库时间）过了多少天 */
export function idleDays(memory: UserMemoryRow, now: Date = new Date()): number {
  const anchor = memory.lastUsedAt ?? memory.createdAt
  return Math.max(0, Math.floor((now.getTime() - new Date(anchor).getTime()) / DAY_MS))
}

/**
 * 标记这些记忆刚被用进上下文。
 *
 * 读取路径每轮都会调，所以合并成一条 UPDATE。
 * 不在这里做异常处理 —— 由调用方 fire-and-forget，记账失败不该影响回答。
 */
export async function markUsed(ids: number[], now: Date = new Date()): Promise<void> {
  if (ids.length === 0) return
  const placeholders = ids.map(() => '?').join(',')
  await execute(
    `UPDATE \`user_memory\` SET last_used_at = ?, use_count = use_count + 1 ` +
    `WHERE id IN (${placeholders})`,
    [now, ...ids],
  )
}

/**
 * 认知轨的容量管理。
 *
 * 认知**不随时间衰减**（见 HALF_LIFE_DAYS 的说明），所以它不会像事件那样自己退场。
 * 聊得越久攒得越多，攒到一定程度会把归纳的提示词撑爆 ——
 * 那一步要塞进**全部当前认知**才能正常判断。
 *
 * 注意淘汰判据是"分数最低"而**不是"最老"**，这和"认知不按时间衰减"是同一条原则：
 * **只按重要性淘汰，不按年龄淘汰**。
 *
 * `MAX_BELIEFS` 定义在 store 里，因为归纳和容量管理必须用同一个数 ——
 * 两处不一致的话，中间那段认知就没人管了（见 store.ts 的说明）。
 */

/**
 * 认知轨的容量管理。返回这次淘汰了几条。
 * 用归档而不是删除，和事件轨的处理保持一致，也仍然可逆。
 */
async function enforceBeliefLimit(userId: number, now: Date): Promise<ArchivedItem[]> {
  const beliefs = await listActiveBeliefs(userId, MAX_BELIEFS + 200)
  if (beliefs.length <= MAX_BELIEFS) return []

  const sorted = [...beliefs].sort((a, b) => effectiveScore(b, now) - effectiveScore(a, now))
  const doomed = sorted.slice(MAX_BELIEFS)

  for (const belief of doomed) {
    await execute('UPDATE `user_memory` SET archived_at = ? WHERE id = ?', [now, belief.id])
  }
  return doomed.map((belief) => ({
    id: belief.id,
    content: belief.content,
    effective: effectiveScore(belief, now),
    idleDays: idleDays(belief, now),
  }))
}

export interface ArchivedItem {
  id: number
  content: string
  effective: number
  idleDays: number
}

export interface MaintainReport {
  scanned: number
  archived: number
  /** 这次归档了哪些（不是删了，随时能捞回来） */
  items: ArchivedItem[]
  /** 之前就已经归档、这次没动的条数 */
  alreadyArchived: number
  /** 因为认知轨超过容量上限而淘汰的条数（和上面的"闲置归档"是两回事） */
  beliefsDropped: number
}

/**
 * 扫描并归档该退场的记忆。
 *
 * 归档要**同时**满足两个条件：有效分低 **且** 闲置够久。
 * 只看分数会误伤"刚存下的低分记忆"；只看时间会误伤"高分但很久没聊到"的 ——
 * 而后者恰恰最不该丢（长期目标、重要关系往往隔几个月才被提一次）。
 */
export async function maintainMemories(
  userId: number,
  now: Date = new Date(),
): Promise<MaintainReport> {
  const all = await listForMaintenance(userId)

  const report: MaintainReport = {
    scanned: all.length,
    archived: 0,
    items: [],
    alreadyArchived: 0,
    beliefsDropped: 0,
  }

  for (const memory of all) {
    if (memory.archivedAt) {
      report.alreadyArchived++
      continue
    }
    // 被取代的认知是演化链的一环（历史证据），本身就不参与注入，不需要归档
    if (memory.supersededBy) continue

    const effective = effectiveScore(memory, now)
    const idle = idleDays(memory, now)
    if (effective >= ARCHIVE_SCORE || idle < ARCHIVE_IDLE_DAYS) continue

    await execute('UPDATE `user_memory` SET archived_at = ? WHERE id = ?', [now, memory.id])
    report.archived++
    report.items.push({
      id: memory.id,
      content: memory.content,
      effective,
      idleDays: idle,
    })
  }

  // 认知轨的容量管理 —— 和上面"闲置归档"是两套判据：
  // 那边淘汰"没人用的"，这边淘汰"最不重要的"，后者和年龄无关
  const dropped = await enforceBeliefLimit(userId, now)
  if (dropped.length > 0) {
    report.beliefsDropped = dropped.length
    console.log(`[memory] 认知轨超过 ${MAX_BELIEFS} 条上限，淘汰分数最低的 ${dropped.length} 条：`)
    for (const item of dropped) {
      console.log(`    ${item.content}（有效分 ${item.effective}）`)
    }
  }

  return report
}

/**
 * 把归档的记忆恢复成活跃。
 * 用户哪天又说"那件事又发生了"，这条就该回来 —— 归档本来就该是可逆的。
 */
export async function restoreMemory(id: number): Promise<void> {
  await execute('UPDATE `user_memory` SET archived_at = NULL WHERE id = ?', [id])
}

export interface MaintainAllReport {
  /** 本次真有记忆被归档的用户数 */
  users: number
  archived: number
  items: ArchivedItem[]
}

/**
 * 对所有用户跑一遍维护 —— 定时任务用这个。
 *
 * 注意这里是**进程内定时器**：多实例部署时每个实例都会跑一遍。
 * 因为归档是幂等的（已归档的会被跳过），重复执行不会出错，只是白跑几次。
 * 真要多实例，得换成分布式锁或者独立的定时任务进程。
 */
export async function maintainAllUsers(now: Date = new Date()): Promise<MaintainAllReport> {
  const users = await query<{ id: number; username: string }>(
    'SELECT id, username FROM `user` ORDER BY id',
  )

  const result: MaintainAllReport = { users: 0, archived: 0, items: [] }

  for (const user of users) {
    const report = await maintainMemories(user.id, now)
    if (report.archived === 0) continue

    result.users++
    result.archived += report.archived
    result.items.push(...report.items)

    console.log(`[memory] 用户 #${user.id} ${user.username} 归档 ${report.archived} 条：`)
    for (const item of report.items) {
      console.log(`    ${item.content}（有效分 ${item.effective}，闲置 ${item.idleDays} 天）`)
    }
  }

  return result
}
