import test from 'node:test'
import assert from 'node:assert/strict'
import { effectiveScore, idleDays } from '../src/memory/maintain.js'
import type { MemoryTrack, UserMemoryRow } from '../src/memory/types.js'

/**
 * 有效分与闲置天数的回归测试。
 * 纯函数不连库 —— 这块的公式一旦调错，要么老记忆清得太狠，要么永远清不掉。
 */

const NOW = new Date('2026-10-02T00:00:00')

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

function makeMemory(overrides: Partial<UserMemoryRow> = {}): UserMemoryRow {
  return {
    id: 1,
    userId: 1,
    track: 'episodic' as MemoryTrack,
    content: '用户提到最近睡得不好',
    assertion: 'fact',
    category: 'concern',
    occurredAt: null,
    occurredHint: null,
    score: 0.8,
    mentionCount: 1,
    supersededBy: null,
    supersededAt: null,
    sourceIds: null,
    createdAt: daysAgo(0),
    lastUsedAt: null,
    useCount: 0,
    archivedAt: null,
    ...overrides,
  }
}

test('刚存下、还没用过的记忆，有效分约等于原分', () => {
  const score = effectiveScore(makeMemory({ score: 0.8 }), NOW)
  assert.ok(score > 0.79 && score <= 0.8, `期望接近 0.8，实际 ${score}`)
})

test('闲置天数的锚点：优先用最后使用时间，没用过则看入库时间', () => {
  assert.equal(idleDays(makeMemory({ createdAt: daysAgo(10) }), NOW), 10)
  assert.equal(
    idleDays(makeMemory({ createdAt: daysAgo(100), lastUsedAt: daysAgo(3) }), NOW),
    3,
  )
})

test('事件轨衰减快：闲置一个半衰期（60 天）后掉到约一半', () => {
  const fresh = effectiveScore(makeMemory({ score: 0.8, createdAt: daysAgo(0) }), NOW)
  const aged = effectiveScore(makeMemory({ score: 0.8, createdAt: daysAgo(60) }), NOW)
  assert.ok(aged < fresh * 0.55 && aged > fresh * 0.45, `期望约一半，实际 ${aged} vs ${fresh}`)
})

test('认知轨完全不衰减：闲置一年，分数照旧', () => {
  const fresh = effectiveScore(
    makeMemory({ track: 'semantic', score: 0.8, createdAt: daysAgo(0) }),
    NOW,
  )
  const aged = effectiveScore(
    makeMemory({ track: 'semantic', score: 0.8, createdAt: daysAgo(365) }),
    NOW,
  )
  assert.equal(aged, fresh)

  // 这条是被"家里人身体不好"那个质疑改出来的：
  // 只说了一次、之后再没提过的关键信息，不该因为时间流逝就被冲淡。
  // 认知过时该由 supersede 处理，不是靠衰减到阈值以下碰运气。
  const veryOld = effectiveScore(
    makeMemory({ track: 'semantic', score: 0.9, createdAt: daysAgo(3650) }),
    NOW,
  )
  assert.equal(veryOld, 0.9)
})

test('只有事件轨随时间衰减', () => {
  const fresh = effectiveScore(
    makeMemory({ track: 'episodic', score: 0.8, createdAt: daysAgo(0) }),
    NOW,
  )
  const aged = effectiveScore(
    makeMemory({ track: 'episodic', score: 0.8, createdAt: daysAgo(365) }),
    NOW,
  )
  assert.ok(aged < fresh, `事件应该随时间衰减，实际 ${aged} vs ${fresh}`)
})

test('衰减有下限：再久也不会低于原分的 30%', () => {
  const veryOld = effectiveScore(makeMemory({ score: 0.8, createdAt: daysAgo(3650) }), NOW)
  assert.ok(veryOld >= 0.8 * 0.3 - 0.001, `不该低于下限，实际 ${veryOld}`)
})

test('被用过很多次会抬高有效分，但加成封顶', () => {
  const never = effectiveScore(makeMemory({ score: 0.5, createdAt: daysAgo(0) }), NOW)
  const used3 = effectiveScore(makeMemory({ score: 0.5, createdAt: daysAgo(0), useCount: 3 }), NOW)
  const used99 = effectiveScore(makeMemory({ score: 0.5, createdAt: daysAgo(0), useCount: 99 }), NOW)
  const used5 = effectiveScore(makeMemory({ score: 0.5, createdAt: daysAgo(0), useCount: 5 }), NOW)

  assert.ok(used3 > never)
  assert.equal(used99, used5)
})

test('被用过会重置衰减起点：老记忆只要还在被引用，就不会掉分', () => {
  const forgotten = effectiveScore(
    makeMemory({ score: 0.8, createdAt: daysAgo(300), lastUsedAt: null }),
    NOW,
  )
  const stillUsed = effectiveScore(
    makeMemory({ score: 0.8, createdAt: daysAgo(300), lastUsedAt: daysAgo(1), useCount: 10 }),
    NOW,
  )
  assert.ok(stillUsed > 0.8 * 1.1, `被持续用到的应该保持高分，实际 ${stillUsed}`)
  assert.ok(forgotten < 0.4, `长期没人用的应该掉下来，实际 ${forgotten}`)
})

test('有效分不会超过 1', () => {
  const score = effectiveScore(
    makeMemory({ score: 1, createdAt: daysAgo(0), useCount: 99, mentionCount: 99 }),
    NOW,
  )
  assert.ok(score <= 1)
})
