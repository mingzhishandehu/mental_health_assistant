import { execute, query } from '../db.js'
import type { CapturedEvent, UserMemoryRow } from './types.js'

/**
 * 记忆的读写（v2：双轨）。
 *
 * 写入只往 **episodic 轨**追加事件，永不修改、永不覆盖 ——
 * 这样"用户 3 月说过什么"永远查得到，时间线是完整的。
 * 归纳出的语义认知（semantic 轨）由 consolidate 模块负责写，不在这里。
 */

/** SELECT 的公共字段，避免每个查询各写一遍、哪天加列漏掉一个 */
const MEMORY_FIELDS =
  'id, user_id AS userId, track, content, assertion, category, ' +
  'occurred_at AS occurredAt, occurred_hint AS occurredHint, score, ' +
  'mention_count AS mentionCount, superseded_by AS supersededBy, ' +
  'superseded_at AS supersededAt, source_ids AS sourceIds, created_at AS createdAt, ' +
  'last_used_at AS lastUsedAt, use_count AS useCount, archived_at AS archivedAt'

/** `decimal` 列 mysql2 默认返回字符串（为了不丢精度），统一转回数字 */
function toRow(row: UserMemoryRow & { score: string | number }): UserMemoryRow {
  return { ...row, score: Number(row.score) }
}

/** 太短的"记忆"多半是模型切出来的碎片（"用户很累"），没有长期价值 */
const MIN_CONTENT_LENGTH = 4

export interface SaveEventsResult {
  inserted: number
  /** 命中已有事件、只累加了提及次数的条数 */
  merged: number
  skipped: number
  /**
   * 这一轮涉及到的所有事件 id（新增的和命中合并的都算）。
   * 归纳阶段要靠它知道"这次该拿哪些事件去和已有认知比对"。
   */
  eventIds: number[]
}

export async function saveEvents(input: {
  userId: number
  events: CapturedEvent[]
  conversationId?: string
}): Promise<SaveEventsResult> {
  const result: SaveEventsResult = { inserted: 0, merged: 0, skipped: 0, eventIds: [] }

  for (const event of input.events) {
    const content = event.content.trim()
    if (content.length < MIN_CONTENT_LENGTH) {
      result.skipped++
      continue
    }

    const outcome = await execute(
      'INSERT INTO `user_memory` ' +
      '(user_id, track, content, assertion, category, score, occurred_at, occurred_hint, source_conversation_id) ' +
      'VALUES (?,?,?,?,?,?,?,?,?) ' +
      'ON DUPLICATE KEY UPDATE ' +
      // LAST_INSERT_ID(id) 是 MySQL 的老技巧：走更新分支时，让返回的 insertId
      // 仍然是那一行的 id。否则调用方还得再查一次才知道命中的是哪条。
      '  id = LAST_INSERT_ID(id), ' +
      '  mention_count = mention_count + 1, ' +
      // 同一件事再次提到时保留更高的分数：说过两遍说明它比第一次估计的更重要
      '  score = GREATEST(score, VALUES(score))',
      [
        input.userId,
        'episodic',
        content,
        event.assertion,
        event.category,
        event.score,
        event.occurredAt,
        event.occurredHint,
        input.conversationId ?? null,
      ],
    )

    // MySQL 约定：插入成功 = 1，走 ON DUPLICATE 分支 = 2
    if (outcome.affectedRows === 1) result.inserted++
    else result.merged++
    if (outcome.insertId) result.eventIds.push(outcome.insertId)
  }

  return result
}

/**
 * 事件轨：按"事情发生的时间"倒序。
 * 没解析出发生时间的（"最近""这段时间"）退回按入库时间排 ——
 * 它们至少还有个"什么时候说的"，不该因为时间模糊就被排到最后。
 */
export async function listEvents(userId: number, limit = 30): Promise<UserMemoryRow[]> {
  const rows = await query<UserMemoryRow & { score: string | number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` ` +
    `WHERE user_id = ? AND track = 'episodic' AND archived_at IS NULL ` +
    `ORDER BY COALESCE(occurred_at, created_at) DESC, id DESC LIMIT ?`,
    [userId, limit],
  )
  return rows.map(toRow)
}

/**
 * 认知轨的容量上限。
 *
 * 放在这里是因为它同时是两个地方的默认值，必须一致 ——
 * **归纳时要能看到全部活跃认知，否则看不到的那些就变成"僵尸"**：
 * 既不会被强化、也不会被取代、更不会被淘汰，永久卡在库里。
 * （之前归纳用固定的 50、容量上限是 80，中间那 30 条就是这么卡住的。）
 */
export const MAX_BELIEFS = 80

/** 语义轨：当前仍然有效的认知（没被取代、没被归档的） */
export async function listActiveBeliefs(userId: number, limit = MAX_BELIEFS): Promise<UserMemoryRow[]> {
  const rows = await query<UserMemoryRow & { score: string | number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` ` +
    `WHERE user_id = ? AND track = 'semantic' AND superseded_by IS NULL AND archived_at IS NULL ` +
    `ORDER BY score DESC, mention_count DESC, id DESC LIMIT ?`,
    [userId, limit],
  )
  return rows.map(toRow)
}

/** 已归档的记忆：不再注入上下文，但内容全都留着，随时可回看或恢复 */
export async function listArchived(userId: number): Promise<UserMemoryRow[]> {
  const rows = await query<UserMemoryRow & { score: string | number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` ` +
    `WHERE user_id = ? AND archived_at IS NOT NULL ORDER BY archived_at DESC, id DESC`,
    [userId],
  )
  return rows.map(toRow)
}

/** 维护扫描用：不管归档与否、取代与否，全部拿出来评估 */
export async function listForMaintenance(userId: number): Promise<UserMemoryRow[]> {
  const rows = await query<UserMemoryRow & { score: string | number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` WHERE user_id = ? ORDER BY id`,
    [userId],
  )
  return rows.map(toRow)
}

/**
 * 批量找出这些认知取代的**前身**（演化链的上一环）。
 * 读取时要靠它把"从 X 变成 Y"呈现出来 —— 变化本身才是咨询素材。
 *
 * 一次查完而不是循环单查：N+1 查询在记忆变多之后会非常明显。
 */
export async function listPredecessors(
  beliefIds: number[],
): Promise<Map<number, UserMemoryRow>> {
  const map = new Map<number, UserMemoryRow>()
  if (beliefIds.length === 0) return map

  const placeholders = beliefIds.map(() => '?').join(',')
  const rows = await query<UserMemoryRow & { score: string | number; supersededBy: number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` WHERE superseded_by IN (${placeholders}) ORDER BY id`,
    beliefIds,
  )

  for (const row of rows) {
    // 同一条认知如果叠了多代演化，保留最新的一代做对比 ——
    // 呈现"上一次是什么"就够了，"最早是什么"只会让人读起来费劲
    map.set(Number(row.supersededBy), toRow(row))
  }
  return map
}

/** 按 id 批量读（归纳阶段用） */
export async function listByIds(ids: number[]): Promise<UserMemoryRow[]> {
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(',')
  const rows = await query<UserMemoryRow & { score: string | number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` WHERE id IN (${placeholders}) ORDER BY id`,
    ids,
  )
  return rows.map(toRow)
}

/** 一个用户的全部记忆（含已被取代的），排查问题时用 */
export async function listAll(userId: number): Promise<UserMemoryRow[]> {
  const rows = await query<UserMemoryRow & { score: string | number }>(
    `SELECT ${MEMORY_FIELDS} FROM \`user_memory\` WHERE user_id = ? ORDER BY id`,
    [userId],
  )
  return rows.map(toRow)
}
