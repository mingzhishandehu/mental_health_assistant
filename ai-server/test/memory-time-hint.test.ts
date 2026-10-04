import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveTimeHint } from '../src/memory/timeHint.js'

/**
 * 相对时间解析的回归测试。
 * 不连库、不调模型 —— 这块本来就该是纯函数，也是整个记忆模块里最容易被改坏的地方。
 */

/** 基准时间固定成 2026-10-02，否则测试会随"今天"变化而时好时坏 */
const REF = new Date(2026, 9, 2, 15, 0, 0)

test('昨天 / 前天 / 今天', () => {
  assert.equal(resolveTimeHint('昨天', REF), '2026-10-01')
  assert.equal(resolveTimeHint('前天', REF), '2026-09-30')
  assert.equal(resolveTimeHint('今天', REF), '2026-10-02')
})

test('N 天前', () => {
  assert.equal(resolveTimeHint('3天前', REF), '2026-09-29')
  assert.equal(resolveTimeHint('10 天前', REF), '2026-09-22')
})

test('上周 / N 周前', () => {
  assert.equal(resolveTimeHint('上周', REF), '2026-09-25')
  assert.equal(resolveTimeHint('两周前', REF), '2026-09-18')
})

test('上个月 / N 个月前', () => {
  assert.equal(resolveTimeHint('上个月', REF), '2026-09-02')
  assert.equal(resolveTimeHint('3个月前', REF), '2026-07-02')
})

test('半个月', () => {
  assert.equal(resolveTimeHint('半个月前', REF), '2026-09-17')
})

test('"最近两周"能算出起点 —— 它不该被当成模糊词丢掉', () => {
  assert.equal(resolveTimeHint('最近两周', REF), '2026-09-18')
})

test('真正模糊的说法返回 null，交给 occurred_hint 保底', () => {
  assert.equal(resolveTimeHint('最近', REF), null)
  assert.equal(resolveTimeHint('这段时间', REF), null)
  assert.equal(resolveTimeHint('一直以来', REF), null)
  assert.equal(resolveTimeHint('前阵子', REF), null)
  assert.equal(resolveTimeHint('', REF), null)
  assert.equal(resolveTimeHint(null, REF), null)
})

test('只有月份时取最近一次过去的同月', () => {
  // 现在是 10 月，说"3月"指的是今年 3 月
  assert.equal(resolveTimeHint('3月', REF), '2026-03-01')
  // 说"12月"时，今年 12 月还没到，指的是去年 12 月
  assert.equal(resolveTimeHint('12月', REF), '2025-12-01')
})

test('带年份和日期的完整写法', () => {
  assert.equal(resolveTimeHint('2025年3月15日', REF), '2025-03-15')
  assert.equal(resolveTimeHint('2026年9月', REF), '2026-09-01')
  assert.equal(resolveTimeHint('9月20日', REF), '2026-09-20')
})

test('去年', () => {
  assert.equal(resolveTimeHint('去年', REF), '2025-10-02')
})

test('无法理解的输入不抛异常，只返回 null', () => {
  assert.equal(resolveTimeHint('某个时候', REF), null)
  assert.equal(resolveTimeHint('很久很久', REF), null)
})
