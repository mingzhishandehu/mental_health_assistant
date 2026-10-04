/**
 * 开发期验证脚本：把 PDF / Word 转成纯文本，看看效果。
 *
 * 跑法（在 ai-server 目录下）：
 *   npx tsx scripts/rag-parse-preview.ts <文件路径> [更多文件...]
 *
 * 这个脚本是整个上传功能里最该先跑通的 —— 解析失败的话，
 * 后面入库、编码、检索做得再对也没用。
 */
import { parseFile } from '../src/rag/fileParser.js'

const files = process.argv.slice(2)

if (files.length === 0) {
  console.error('用法: npx tsx scripts/rag-parse-preview.ts <文件路径> [更多文件...]')
  process.exit(1)
}

for (const file of files) {
  const startedAt = Date.now()
  console.log(`\n${file}`)
  try {
    const parsed = await parseFile(file, file)
    console.log(`  格式 ${parsed.format} | ${parsed.length} 字${parsed.pages ? ` | ${parsed.pages} 页` : ''} | 耗时 ${Date.now() - startedAt}ms`)

    for (const warning of parsed.warnings) console.log(`  [提醒] ${warning}`)

    if (parsed.length > 0) {
      console.log(`  ── 开头 200 字 ──`)
      console.log(`  ${parsed.text.slice(0, 200).replace(/\n/g, ' ')}`)
      console.log(`  ── 结尾 100 字 ──`)
      console.log(`  ${parsed.text.slice(-100).replace(/\n/g, ' ')}`)
    }

    // 切分器能吃到多少块，是这一步最实际的产出指标
    const { splitDocument } = await import('../src/rag/chunker.js')
    const chunks = splitDocument({
      id: 0,
      sourceType: 'article',
      title: file,
      content: parsed.text,
      metadata: { categoryName: '', tags: [], publishedAt: null },
    })
    console.log(`  → 按当前切分规则会切成 ${chunks.length} 个片段`)
  } catch (error) {
    console.log(`  解析失败: ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log('')
