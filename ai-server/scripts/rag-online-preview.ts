/**
 * 开发期验证脚本：在线链路「改 → 编码 → 捞 → 排」整体跑一遍。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/rag-online-preview.ts
 *
 * 这个脚本的主角是**多轮对话**里的省略句：
 * "那它怎么办呢" 单看毫无信息，只有把历史补进去才检索得到东西。
 * 所以先看"不改写直接检索"捞到什么，再和改写之后的对比。
 */
import { config } from '../src/config.js'
import { pool } from '../src/db.js'
import { buildRagContext } from '../src/rag/ragContext.js'
import { buildRetrievalQuery, type RewriteMessage } from '../src/rag/queryBuilder.js'
import { retrieve } from '../src/rag/retriever.js'

/** 一段真实的多轮对话：最后一句是典型的省略句 */
const HISTORY: RewriteMessage[] = [
  { role: 'user', content: '我最近失眠很严重，躺下就胡思乱想' },
  { role: 'assistant', content: '听起来这段时间很难熬。能和我说说，是从什么时候开始的吗？' },
  { role: 'user', content: '从上个月换了工作以后就开始了' },
  { role: 'assistant', content: '换工作带来的压力确实会影响到睡眠。' },
]
const FOLLOW_UP = '那它怎么办呢'

try {
  console.log(`\n检索模型 ${config.embedding.model}`)
  console.log(`重排模型 ${config.rerank.model}`)
  console.log(`改写模型 ${config.rewrite.model}\n`)

  // 对照组：不改写，直接拿省略句去检索
  const rawHits = await retrieve(FOLLOW_UP, 3)
  console.log(`【对照】直接拿「${FOLLOW_UP}」检索:`)
  rawHits.forEach((hit, i) => {
    console.log(`  ${i + 1}. ${hit.score.toFixed(4)}  #${hit.documentId} ${hit.title}`)
  })

  // 构造检索查询（默认策略是拼接历史）
  const query = await buildRetrievalQuery(FOLLOW_UP, HISTORY)
  console.log(`\n【构造检索查询】「${FOLLOW_UP}」→「${query}」`)

  // 完整链路
  const context = await buildRagContext(FOLLOW_UP, HISTORY)
  console.log(`\n【完整链路】`)
  if (!context) {
    console.log('  没有拿到上下文（未命中或降级）')
  } else {
    console.log(`  实际检索用的查询: ${context.query}`)
    context.chunks.forEach((chunk, i) => {
      const score = context.scores[i]
      console.log(
        `  ${i + 1}. ${score === undefined ? '（未重排）' : score.toFixed(4)}  #${chunk.documentId} ${chunk.title}`,
      )
    })
  }

  // 没有历史时不该做任何加工，直接用原句
  const noHistory = await buildRetrievalQuery('我最近总是失眠', [])
  console.log(
    `\n【无历史】原样返回: 「${noHistory}」${noHistory === '我最近总是失眠' ? ' （正确）' : ' ← 要查'}`,
  )

  // 知识库里根本没有的内容，应该返回 null 走纯共情，而不是硬凑一段
  const offTopic = await buildRagContext('今天北京天气怎么样，适合出门吗', [])
  console.log(
    `\n【库外问题】${offTopic ? `竟然捞到了 ${offTopic.chunks.length} 条 ← 要查，本该走纯共情` : '返回 null，走纯共情（正确）'}`,
  )
} finally {
  // 不关连接池，进程会一直挂在这里不退出
  await pool.end()
}
