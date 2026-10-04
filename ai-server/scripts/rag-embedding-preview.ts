/**
 * 开发期验证脚本：跑通"加载 → 切分 → 编码"，并检查向量到底有没有用。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/rag-embedding-preview.ts
 *
 * 只验证"编码"这一步，不落库。重点看三件事：
 *   1. 请求通不通、维度多少、耗时多少
 *   2. 向量有没有归一化、JSON 存下来要多大（决定后面怎么存）
 *   3. **语义是否真的可分** —— 拿几个真实问题去比相似度，看前排命中的是不是对的文章
 *      第 3 条最重要：前两条都只证明"接口能通"，只有它证明"向量有意义"。
 */
import { config } from '../src/config.js'
import { pool } from '../src/db.js'
import { loadAllDocuments } from '../src/rag/documentLoader.js'
import { splitDocument } from '../src/rag/chunker.js'
import { embedQuery, embedTexts, isEmbeddingConfigured } from '../src/rag/embedding.js'

/** 余弦相似度。注意：若向量已归一化，它等价于点积 */
function cosine(a: number[], b: number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

try {
  if (!isEmbeddingConfigured()) {
    console.error('未配置 EMBEDDING_API_KEY，无法继续')
    process.exit(1)
  }

  const docs = await loadAllDocuments()
  const chunks = docs.flatMap((doc) => splitDocument(doc))
  console.log(`\n模型: ${config.embedding.model}`)
  console.log(`语料: ${docs.length} 篇文章 → ${chunks.length} 个片段\n`)

  const startedAt = Date.now()
  const vectors = await embedTexts(chunks.map((chunk) => chunk.content))
  const elapsed = Date.now() - startedAt

  const dimensions = vectors[0].length
  const norm = Math.sqrt(vectors[0].reduce((sum, v) => sum + v * v, 0))
  const jsonSize = JSON.stringify(vectors[0]).length

  console.log(`编码完成: ${vectors.length} 条，耗时 ${elapsed}ms（平均 ${Math.round(elapsed / vectors.length)}ms/条）`)
  console.log(`向量维度: ${dimensions}`)
  console.log(`前 5 个值: ${vectors[0].slice(0, 5).map((v) => v.toFixed(5)).join(', ')}`)
  console.log(
    `第 1 条模长: ${norm.toFixed(6)}` +
    `（${Math.abs(norm - 1) < 0.01 ? '已归一化，余弦可直接退化成点积' : '未归一化，算相似度时必须除以模长'}）`,
  )
  console.log(
    `存储估算: 单条 JSON ${(jsonSize / 1024).toFixed(1)} KB，` +
    `${vectors.length} 条约 ${((jsonSize * vectors.length) / 1024 / 1024).toFixed(2)} MB\n`,
  )

  // ---- 语义验证：这才是"编码有没有用"的证据 ----
  const questions = [
    '我最近总是失眠，躺下就忍不住想事情',
    '和父母说话总是说不到两句就吵起来',
    '考试前特别紧张，脑子一片空白',
  ]

  for (const question of questions) {
    const questionVector = await embedQuery(question)
    const ranked = chunks
      .map((chunk, i) => ({ chunk, score: cosine(questionVector, vectors[i]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)

    console.log(`问题: ${question}`)
    for (const { chunk, score } of ranked) {
      console.log(`  ${score.toFixed(4)}  #${chunk.documentId} ${chunk.title}`)
    }
    // 分差比绝对分数更能说明问题：短文本的余弦值普遍落在 0.3~0.6 区间，
    // 关键看 top1 有没有明显领先（0.05 是经验阈值，不是定理）
    const spread = ranked[0].score - ranked[2].score
    console.log(
      `  （top1 领先 top3 ${spread.toFixed(4)}：${spread >= 0.05 ? '区分度可以' : '差距偏小，要留意'}）\n`,
    )
  }
} finally {
  // 不关连接池，进程会一直挂在这里不退出
  await pool.end()
}
