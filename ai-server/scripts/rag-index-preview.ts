/**
 * 开发期验证脚本：跑通「加载 → 切分 → 编码 → 存」，并验证写入策略真的省了调用。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/rag-index-preview.ts
 *
 * 三次索引，各证明一件事：
 *   第 1 次 —— 首次建立，所有块都该被编码
 *   第 2 次 —— 内容没变，**应该 0 次编码**（这才能证明向量复用真的生效）
 *   第 3 次 —— 手动塞一条孤儿块，应该被清理掉（证明下线内容不会残留在索引里）
 */
import { execute, pool } from '../src/db.js'
import { getIndexStats, indexAllDocuments } from '../src/rag/chunkStore.js'

function report(label: string, result: Awaited<ReturnType<typeof indexAllDocuments>>) {
  const total = result.results.reduce((sum, r) => sum + r.total, 0)
  const reused = result.results.reduce((sum, r) => sum + r.reused, 0)
  const encoded = result.results.reduce((sum, r) => sum + r.encoded, 0)
  console.log(
    `  ${label}: ${result.results.length} 篇 → ${total} 块 | ` +
    `复用向量 ${reused} | 调用编码 ${encoded} | 清理孤儿 ${result.orphansDeleted}`,
  )
  // 注意返回值要带上 orphansDeleted，否则下面引用它只会打印 undefined
  return { total, reused, encoded, orphansDeleted: result.orphansDeleted }
}

try {
  console.log('')

  const first = report('第 1 次（首次建立）', await indexAllDocuments())

  const second = report('第 2 次（内容未变）', await indexAllDocuments())
  console.log(
    `  → 复用生效: ${second.encoded === 0 ? '是，零次编码' : `否，仍有 ${second.encoded} 次编码 ← 要查`}\n`,
  )

  // 孤儿块：模拟"文章被下线/删除，但它的块还留在索引里"的情况
  await execute(
    'INSERT INTO `rag_chunk` (chunk_key, source_type, document_id, chunk_index, document_title, content, content_hash) ' +
    "VALUES ('article-99999-0','article',99999,0,'（测试孤儿块）','验证脚本插入，应当被下一次索引清理掉','test-orphan-hash')",
  )
  const dirty = await getIndexStats()
  const third = report('第 3 次（含 1 条孤儿块）', await indexAllDocuments())
  const clean = await getIndexStats()

  console.log(
    `  → 插入孤儿后表内 ${dirty.total} 块，清理 ${third.orphansDeleted} 条，剩 ${clean.total} 块 ` +
    `${third.orphansDeleted === 1 && clean.total === first.total ? '（符合预期）' : '← 要查'}\n`,
  )

  console.log(`最终状态: ${clean.documents} 篇文档 / ${clean.total} 块 / ${clean.withVector} 块带向量`)
  console.log(
    `${clean.total === clean.withVector ? '（全部块都有向量）' : `← 有 ${clean.total - clean.withVector} 块缺向量，要查`}\n`,
  )
} finally {
  // 不关连接池，进程会一直挂在这里不退出
  await pool.end()
}
