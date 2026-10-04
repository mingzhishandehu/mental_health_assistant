/**
 * 开发期验证脚本：跑通"加载 → 切分"，检查切出来的块对不对。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/rag-chunk-preview.ts
 *
 * 注意：库里现有文章平均 313 字，比 chunkSize(400) 还短，
 * 所以真实数据基本"一篇 = 一块"，切分逻辑压根不会触发。
 * 因此脚本后半段自己拼一篇长文出来，专门逼出降级和重叠。
 */
import { pool } from '../src/db.js'
import { loadAllDocuments } from '../src/rag/documentLoader.js'
import { DEFAULT_CHUNK_SIZE, splitDocument } from '../src/rag/chunker.js'
import type { Document } from '../src/rag/types.js'

try {
  const docs = await loadAllDocuments()
  const all = docs.flatMap((doc) => splitDocument(doc))

  console.log(`\n${docs.length} 篇文章 → ${all.length} 个片段（chunkSize = ${DEFAULT_CHUNK_SIZE}）\n`)

  // 硬指标：任何一块都不该超过 chunkSize。超了就是聚合逻辑或降级逻辑写错了
  const oversize = all.filter((chunk) => chunk.content.length > DEFAULT_CHUNK_SIZE)
  const lengths = all.map((chunk) => chunk.content.length)
  console.log(`超限片段: ${oversize.length} 个 ${oversize.length ? '← 要查' : '（全部合规）'}`)
  console.log(
    `片段长度: 最短 ${Math.min(...lengths)} / 平均 ${Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length)} / 最长 ${Math.max(...lengths)}\n`,
  )

  // 真正被切开的文章（>1 块）才值得看一眼
  const multi = docs
    .map((doc) => ({ doc, count: splitDocument(doc).length }))
    .filter((item) => item.count > 1)
  console.log(multi.length ? `被切成多块的文章：` : `没有一篇文章被切开（都短于 chunkSize）`)
  for (const { doc, count } of multi) console.log(`  #${doc.id} ${doc.title} → ${count} 块`)

  // ---- 压力测试：造一篇长文，验证降级链和块间重叠 ----
  const longest = [...docs].sort((a, b) => b.content.length - a.content.length)[0]
  const fake: Document = {
    ...longest,
    id: 9999,
    title: '压力测试（20 篇文章拼成一篇长文）',
    // 每篇前面加个标记段，这样从块的开头就能看出它覆盖到哪几篇
    content: docs.map((doc, i) => `【第${i + 1}篇｜${doc.title}】\n\n${doc.content}`).join('\n\n'),
  }
  const chunks = splitDocument(fake)

  console.log(`\n压力测试: ${fake.content.length} 字 → ${chunks.length} 块（只列前 6 块）`)
  chunks.slice(0, 6).forEach((chunk, i) => {
    const head = chunk.content.slice(0, 26).replace(/\n/g, ' ')
    const tail = chunk.content.slice(-22).replace(/\n/g, ' ')
    console.log(`  块${i} ${String(chunk.content.length).padStart(4)} 字 | ${head}...  ...${tail}`)
  })

  // 重叠是否真的生效：下一块的第一个段落，必须能在上一块里找到。
  // 用"前 20 个字"去匹配是不准的 —— 重叠前缀可能只有 9 个字（一个短段落），
  // 那前 20 字就跨过了重叠区、伸进了新内容，明明生效也会判成失效。
  let checked = 0
  let missed = 0
  for (let i = 1; i < chunks.length; i++) {
    const firstUnit = chunks[i].content.split('\n\n')[0]
    // 以标题开头的块在 splitOnHeading 开启时**故意**不带重叠（标题是主题边界），
    // 这里跳过，否则会把设计当成 bug 报出来
    if (/^#{1,6}\s/.test(firstUnit)) continue
    checked++
    if (!chunks[i - 1].content.includes(firstUnit)) missed++
  }
  console.log(
    `\n重叠检测: 检查 ${checked} 处相邻块，失效 ${missed} 处 ${missed ? '← 要查' : '（全部生效）'}`,
  )

  // ---- 标题断块：开 / 关对比。标题是主题边界，断块会让块变多、变小 ----
  const byHeading = splitDocument(fake, { splitOnHeading: true })
  const byLength = splitDocument(fake, { splitOnHeading: false })
  const avg = (list: typeof byHeading) => Math.round(list.reduce((s, c) => s + c.content.length, 0) / list.length)
  console.log(`\n标题断块对比（同一篇 ${fake.content.length} 字长文）:`)
  console.log(`  开 → ${byHeading.length} 块，平均 ${avg(byHeading)} 字`)
  console.log(`  关 → ${byLength.length} 块，平均 ${avg(byLength)} 字`)
  console.log(`  第一块开头: 开「${byHeading[0].content.slice(0, 18).replace(/\n/g, ' ')}」`)
  console.log(`              关「${byLength[0].content.slice(0, 18).replace(/\n/g, ' ')}」`)

  // ---- 极端输入：整段没有标点，只能硬切 ----
  const noPunctuation: Document = {
    ...longest,
    id: 9998,
    title: '极端输入（单段无标点）',
    content: '焦虑'.repeat(500),
  }
  const hard = splitDocument(noPunctuation)
  console.log(
    `\n极端输入: ${noPunctuation.content.length} 字无标点 → ${hard.length} 块，` +
    `最长 ${Math.max(...hard.map((c) => c.content.length))} 字（应等于 ${DEFAULT_CHUNK_SIZE}）`,
  )
  console.log(`\n片段 id 示例: ${chunks.slice(0, 3).map((c) => c.id).join(', ')}\n`)
} finally {
  // 不关连接池，进程会一直挂在这里不退出
  await pool.end()
}
