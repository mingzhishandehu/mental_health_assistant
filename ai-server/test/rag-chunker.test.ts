import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_CHUNK_SIZE, splitDocument } from '../src/rag/chunker.js'
import type { Document } from '../src/rag/types.js'

/**
 * 切分的回归测试。
 * 不连数据库：全部用构造出来的 Document，这样 npm test 在任何机器上都能跑。
 * （之前切分只靠 scripts 里的预览脚本验证，那要连库，CI 里跑不了。）
 */

function makeDoc(content: string, id = 1): Document {
  return {
    id,
    sourceType: 'article',
    title: '测试文章',
    content,
    metadata: { categoryName: '测试分类', tags: ['标签A'], publishedAt: '2026-01-01 00:00:00' },
  }
}

/** 造 n 个结构相似的段落，每段约 45 字 */
function paragraphs(n: number): string {
  return Array.from({ length: n }, (_, i) => `第${i}段：${'内容'.repeat(20)}`).join('\n\n')
}

test('短于 chunkSize 的文档只产生一块', () => {
  const chunks = splitDocument(makeDoc('很短的一段话。'))
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].content, '很短的一段话。')
})

test('块继承文档的溯源信息，id 与序号连续', () => {
  const chunks = splitDocument(makeDoc(paragraphs(20), 42))
  assert.ok(chunks.length > 1)
  chunks.forEach((chunk, i) => {
    assert.equal(chunk.id, `article-42-${i}`)
    assert.equal(chunk.index, i)
    assert.equal(chunk.documentId, 42)
    assert.equal(chunk.title, '测试文章')
    assert.equal(chunk.metadata.categoryName, '测试分类')
  })
})

test('默认不按标题断块：短文仍然是完整的一块', () => {
  const content = ['## 第一节', 'A'.repeat(30), '## 第二节', 'B'.repeat(30)].join('\n\n')
  // 80 多字的一篇文章，两个小标题 —— 它是一个完整主题，不该被拆碎
  assert.equal(splitDocument(makeDoc(content)).length, 1)
})

test('开启 splitOnHeading 后按标题断块，标题成为新块的开头', () => {
  const content = ['## 第一节', 'A'.repeat(30), '## 第二节', 'B'.repeat(30)].join('\n\n')
  const chunks = splitDocument(makeDoc(content), { splitOnHeading: true })
  assert.equal(chunks.length, 2)
  assert.ok(chunks[0].content.startsWith('## 第一节'))
  assert.ok(chunks[1].content.startsWith('## 第二节'))
})

test('标题断块时不带重叠（否则两个主题又混回一块）', () => {
  const content = ['## 第一节', 'A'.repeat(30), '## 第二节', 'B'.repeat(30)].join('\n\n')
  const chunks = splitDocument(makeDoc(content), { splitOnHeading: true })
  // 第二块必须以标题开头，不能把上一块的尾巴拖在前面
  assert.equal(chunks[1].content.split('\n\n')[0], '## 第二节')
})

test('开启标题断块时，以 # 开头的普通段落不会被误判（标题必须带空格）', () => {
  const content = ['#话题标签', '正文'.repeat(10)].join('\n\n')
  assert.equal(splitDocument(makeDoc(content), { splitOnHeading: true }).length, 1)
})

test('相邻块之间带重叠，下一块的第一个段落来自上一块', () => {
  const chunks = splitDocument(makeDoc(paragraphs(20)))
  assert.ok(chunks.length > 1)
  for (let i = 1; i < chunks.length; i++) {
    const firstUnit = chunks[i].content.split('\n\n')[0]
    assert.ok(
      chunks[i - 1].content.includes(firstUnit),
      `块${i} 的开头 "${firstUnit.slice(0, 12)}…" 不在块${i - 1} 中，重叠失效`,
    )
  }
})

test('任何块都不超过 chunkSize', () => {
  const chunks = splitDocument(makeDoc(paragraphs(30)))
  for (const chunk of chunks) {
    assert.ok(chunk.content.length <= DEFAULT_CHUNK_SIZE, `块超限 ${chunk.content.length} 字`)
  }
})

test('单段无标点长文被硬切兜底，最长正好等于 chunkSize', () => {
  const chunks = splitDocument(makeDoc('焦虑'.repeat(500))) // 1000 字，一个标点都没有
  assert.equal(chunks.length, 3)
  assert.equal(Math.max(...chunks.map((c) => c.content.length)), DEFAULT_CHUNK_SIZE)
})

test('overlap 超过半块时被压下来，不会死循环', () => {
  const chunks = splitDocument(makeDoc(paragraphs(10)), { chunkSize: 100, overlap: 999 })
  assert.ok(chunks.length > 1)
  for (const chunk of chunks) assert.ok(chunk.content.length <= 100)
})

test('chunkSize 低于下限时被抬到 50', () => {
  const chunks = splitDocument(makeDoc(paragraphs(3)), { chunkSize: 1, overlap: 0 })
  for (const chunk of chunks) assert.ok(chunk.content.length <= 50 || chunk.content.split('\n\n').length === 1)
})
