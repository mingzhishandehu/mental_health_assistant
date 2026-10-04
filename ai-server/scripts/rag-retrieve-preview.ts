/**
 * 开发期验证脚本：跑通在线链路的「捞 → 排」。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/rag-retrieve-preview.ts
 *
 * 重点看两件：
 *   1. 检索能不能把对的文章捞进候选（能不能捞到，是重排的前提）
 *   2. 重排有没有改变顺序、改得对不对 —— 顺序完全一样的话，这一步就不值得留
 */
import { config } from '../src/config.js'
import { pool } from '../src/db.js'
import { isRerankConfigured, rerank } from '../src/rag/rerank.js'
import { retrieve } from '../src/rag/retriever.js'

const QUESTIONS = [
  '我最近总是失眠，躺下就忍不住想事情',
  '和父母说话总是说不到两句就吵起来',
  '考试前特别紧张，脑子一片空白',
]

/** 向量检索先粗筛多少个候选 —— 重排只对少量候选做，所以这一步决定重排的上限 */
const CANDIDATES = 8
/** 打印前几名 */
const SHOW = 5

try {
  if (!isRerankConfigured()) {
    console.error('未配置 RERANK_API_KEY')
    process.exit(1)
  }

  console.log(`\n检索模型 ${config.embedding.model}`)
  console.log(`重排模型 ${config.rerank.model}\n`)

  for (const question of QUESTIONS) {
    const candidates = await retrieve(question, CANDIDATES)

    const startedAt = Date.now()
    const reranked = await rerank(question, candidates.map((c) => c.content))
    const elapsed = Date.now() - startedAt

    console.log(`问题: ${question}`)
    console.log(`  向量检索 top${SHOW}:`)
    candidates.slice(0, SHOW).forEach((chunk, i) => {
      console.log(`    ${i + 1}. ${chunk.score.toFixed(4)}  #${chunk.documentId} ${chunk.title}`)
    })

    console.log(`  重排后 top${SHOW}（耗时 ${elapsed}ms）:`)
    reranked.slice(0, SHOW).forEach((item, i) => {
      const chunk = candidates[item.index]
      const moved = item.index - i
      const tag = moved === 0 ? '未动' : moved > 0 ? `上移${moved}位` : `下移${-moved}位`
      console.log(
        `    ${i + 1}. ${item.score.toFixed(4)}  #${chunk.documentId} ${chunk.title}  (原是第 ${item.index + 1} 位，${tag})`,
      )
    })

    // top-1 有没有变，是这一步最直接的产出指标
    console.log(`  → top-1 ${reranked[0].index === 0 ? '未变化' : `由第 1 位换成原第 ${reranked[0].index + 1} 位`}\n`)
  }
} finally {
  await pool.end()
}
