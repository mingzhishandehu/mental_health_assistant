import 'dotenv/config'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 全量迁移执行器：按依赖顺序跑完 scripts/ 下全部 10 个 migrate-*.mjs。
 * 跑法：npm run migrate:all
 *
 * 顺序依据（不是文件名字母序，是表/列的依赖关系）：
 *
 *  1. 20260816-security            ALTER user 加密保两列                 （无依赖）
 *  2. 20260929-knowledge-document  建 knowledge_document 表              （无依赖）
 *  3. 20260929-rag-chunk           建 rag_chunk 表                       （无依赖）
 *  4. 20261001-user-memory         建 user_memory 表（v1 结构）          （无依赖）
 *  5. 20261002-memory-v2           DROP/重建 user_memory（v2 双轨结构）  —— 必须在 4 之后、
 *                                  表为空时才重建；重排在 4 前会漏掉 v1 的历史语义
 *  6. 20261002-memory-maintenance  给 user_memory 加维护三列+索引        —— 必须在 5 之后，
 *                                  否则 5 的重建会把新加的列抹掉
 *  7. 20261003-crisis              user 加 is_super_admin + 建 crisis_alert 表 —— 必须在 8/10 之前
 *  8. 20261003-alert-hash          crisis_alert 加 message_hash 列       —— 依赖 7 建表，
 *                                  排在 7 前会因表不存在直接报错
 *  9. 20261003-risk-score          crisis_alert 加 risk_score 列         —— 同样依赖 7 建表
 * 10. 20261003-contact-audit       建 admin_contact_view_log 审计表      （无依赖，放最后）
 *
 * 全部迁移都自带幂等保护（先探测列/表是否存在再执行），重复执行安全。
 * 新环境建库直接用 sql/schema.sql 即可，本脚本主要用于已有旧库的增量升级；
 * 在 schema.sql 建出的新库上跑也安全 —— 各迁移会识别到列/表已存在并跳过。
 */

const ORDER = [
  'migrate-20260816-security.mjs',
  'migrate-20260929-knowledge-document.mjs',
  'migrate-20260929-rag-chunk.mjs',
  'migrate-20261001-user-memory.mjs',
  'migrate-20261002-memory-v2.mjs',
  'migrate-20261002-memory-maintenance.mjs',
  'migrate-20261003-crisis.mjs',
  'migrate-20261003-alert-hash.mjs',
  'migrate-20261003-risk-score.mjs',
  'migrate-20261003-contact-audit.mjs',
]

const here = path.dirname(fileURLToPath(import.meta.url))

let failed = 0
for (let i = 0; i < ORDER.length; i++) {
  const file = ORDER[i]
  console.log(`\n[${ i + 1 }/${ ORDER.length }] >>> ${ file }`)
  const result = spawnSync(process.execPath, [path.join(here, file)], { stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`\n✗ ${ file } 执行失败（退出码 ${ result.status }），中止后续迁移。`)
    failed = result.status ?? 1
    break
  }
}

if (failed === 0) {
  console.log(`\n✓ 全部 ${ ORDER.length } 个迁移执行完毕。`)
} else {
  process.exit(failed)
}
