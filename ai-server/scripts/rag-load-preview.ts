/**
 * 开发期验证脚本：把"文档加载"这一步单独跑一遍，看拿到的数据对不对。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/rag-load-preview.ts
 *
 * 为什么不放 src/：tsconfig 的 include 只收 src/**\/*.ts，
 * 放这里 build 不会编译它，它只是开发时的一次性工具。
 */
import { pool } from '../src/db.js'
import { cleanContent, createCleanupReport, loadAllDocuments } from '../src/rag/documentLoader.js'

try {
  const docs = await loadAllDocuments()

  console.log(`\n加载到 ${docs.length} 篇已发布文章\n`)

  let total = 0
  for (const doc of docs) {
    total += doc.content.length
    const clean = doc.content.replace(/\n/g, ' ')
    console.log(`#${doc.id} ${doc.title}`)
    console.log(
      `  分类: ${doc.metadata.categoryName || '-'}` +
      ` | 标签: ${doc.metadata.tags.join('/') || '无'}` +
      ` | 发布: ${doc.metadata.publishedAt ?? '-'}`,
    )
    // 清洗是否干净，就看这两个信号：还有没有尖括号、段落是否被保住了
    const leftover = /<[^>]+>/.test(doc.content) ? '有（要查）' : '无'
    const paragraphs = doc.content.split('\n\n').length
    console.log(`  清洗后 ${doc.content.length} 字 | 段落 ${paragraphs} | 残留标签: ${leftover}`)
    console.log(`  开头: ${clean.slice(0, 60)}...`)
  }

  // 这两个数是下一步切分的输入：知道总量，才知道该切多长
  console.log(`\n正文合计 ${total} 字，平均 ${docs.length ? Math.round(total / docs.length) : 0} 字/篇`)
  console.log(`按 400 字切片粗估约 ${Math.ceil(total / 400)} 个片段\n`)

  // 告警演练：真实数据里的标签全都认识，告警路径根本没被触发过。
  // 用编辑器私有标签造个样本，确认"格式变了"真的能被认出来。
  const demo = createCleanupReport()
  const demoOut = cleanContent(
    '<p>前</p><mp-common-checkbox>勾选</mp-common-checkbox><p>后</p>',
    demo,
  )
  console.log('告警演练（模拟编辑器换了新标签）:')
  console.log(`  识别到未登记标签: ${demo.unknownTags.size ? [...demo.unknownTags].join(', ') : '（无）'}`)
  console.log(`  未知标签仍产生换行: ${demoOut === '前\n\n勾选\n\n后' ? '是' : `否 ← ${JSON.stringify(demoOut)}`}\n`)
} finally {
  // 不关连接池，进程会一直挂在这里不退出
  await pool.end()
}
