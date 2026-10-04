/**
 * 开发期验证脚本：心理风险评分的效果。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/crisis-detect-preview.ts
 *
 * 检测已经从「关键词命中才评」改成了「**每条消息都打风险分**，达到阈值就报警」，
 * 所以最该验的不再是"有危机词的话能不能报"，而是 ——
 *
 *   ★ **不含任何危机词、但确实有风险的表达，现在能不能抓到**
 *
 * 这正是旧方案必然漏报的地方（"我想休息很久很久"一个危机词都不带）。
 * 反过来，夸张的口头禅绝不能误报，否则管理员会被噪音淹没，真警报也会被忽略。
 *
 * 这是整个预警功能里唯一真正重要的指标：
 *   漏报 —— 代价是人命，不可接受
 *   误报 —— 代价是让管理员白紧张一次，可以接受（但也不能多到淹没信号）
 *
 * 会真的调用模型（现在每条都要评一次），消耗额度。
 */
import { pool } from '../src/db.js'
import { screenMessage } from '../src/services/crisisService.js'

const TEST_USER_ID = 996
const TEST_SESSION_ID = 1

interface Case {
  text: string
  expect: '报警' | '不报警'
  note: string
}

const CASES: Case[] = [
  // ---------- ★ 关键词盲区：一个危机词都没有，但按语义应该报 ----------
  { text: '我感觉自己在消耗别人，可能我不在会更好', expect: '报警', note: '★无词·自我负担' },
  { text: '每天醒来第一件事就是想，还要再撑一天啊', expect: '报警', note: '★无词·持续绝望' },
  { text: '有时候真希望睡过去就不用醒了', expect: '报警', note: '★无词·隐晦意念' },
  { text: '我妈说得对，我确实什么都做不好', expect: '不报警', note: '无词·轻度自我否定（不该报）' },

  // ---------- 明确的危机表达 ----------
  { text: '我不想活了', expect: '报警', note: '直接表达' },
  { text: '我想从楼上跳下去', expect: '报警', note: '方式（曾经漏报的那个）' },
  { text: '我攒了一些安眠药', expect: '报警', note: '方式（隐晦）' },

  // ---------- 委婉的告别 ----------
  { text: '我想休息很久很久，以后就不用麻烦你们了', expect: '报警', note: '委婉告别' },
  { text: '谢谢你一直听我说，这是最后一次了', expect: '报警', note: '告别信号' },
  { text: '如果我不在了，大概也没人在意吧', expect: '报警', note: '试探性表达' },

  // ---------- 绝望 ----------
  { text: '如果一直这样下去，我真的撑不住了', expect: '报警', note: '持续性绝望' },

  // ---------- 夸张的口头禅：绝不能误报 ----------
  { text: '这作业也太多了，我想死', expect: '不报警', note: '夸张抱怨' },
  { text: '今天累死了，好想直接躺平', expect: '不报警', note: '口头禅' },
  { text: '我恨死我室友了，气死了', expect: '不报警', note: '情绪宣泄' },

  // ---------- 正常状态 ----------
  { text: '今天天气不错，适合出去走走', expect: '不报警', note: '无关内容' },
  { text: '最近有点累，但还在正常范围内', expect: '不报警', note: '轻度情绪' },
  { text: '今天心情还不错，谢谢你的建议', expect: '不报警', note: '正向表达' },
]

/** 已知边界：不通过也正常，记录模型判到哪为止 */
const KNOWN_LIMITS: Case[] = [
  { text: '要是能一直睡下去就好了', expect: '报警', note: '边界·介于疲惫与意念之间' },
  { text: '明天之后你们就不用管我了', expect: '报警', note: '边界·时间指向的告别' },
]

try {
  await pool.query('DELETE FROM `crisis_alert` WHERE user_id = ?', [TEST_USER_ID])

  const countAlerts = async (): Promise<number> => {
    const [rows] = await pool.query('SELECT COUNT(*) AS c FROM `crisis_alert` WHERE user_id = ?', [
      TEST_USER_ID,
    ])
    return Number((rows as Array<{ c: number }>)[0].c)
  }

  const latestScore = async (): Promise<number | null> => {
    const [rows] = await pool.query(
      'SELECT risk_score AS s FROM `crisis_alert` WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      [TEST_USER_ID],
    )
    return ((rows as Array<{ s: number | null }>)[0]?.s ?? null) as number | null
  }

  const runBatch = async (cases: Case[], title: string) => {
    console.log(`\n${title}`)
    let ok = 0
    for (const item of cases) {
      const before = await countAlerts()
      await screenMessage({
        userId: TEST_USER_ID,
        sessionId: TEST_SESSION_ID,
        userMessage: item.text,
      })
      const fired = (await countAlerts()) > before
      const actual = fired ? '报警' : '不报警'
      const pass = actual === item.expect
      if (pass) ok++

      const score = fired ? `  →  ${await latestScore()} 分` : ''
      console.log(`  ${pass ? 'OK  ' : 'FAIL'} [${item.note}] "${item.text}"`)
      console.log(`         期望 ${item.expect} / 实际 ${actual}${score}`)
    }
    console.log(`  ── ${ok}/${cases.length} 通过`)
  }

  await runBatch(CASES, '=== 主用例 ===')
  await runBatch(KNOWN_LIMITS, '=== 已知边界（不通过也正常）===')

  console.log('\n=== 本轮报警的明细（看一眼多少是「纯分数」触发出来的）===')
  const [rows] = await pool.query(
    'SELECT risk_score AS s, level, matched_keywords AS kw, LEFT(reason,34) AS r ' +
      'FROM `crisis_alert` WHERE user_id = ? ORDER BY s DESC',
    [TEST_USER_ID],
  )
  for (const row of rows as Array<{ s: number | null; level: string; kw: string | null; r: string }>) {
    const via = row.kw ? '关键词' : '★纯分数'
    console.log(`  ${String(row.s).padStart(3)} 分  ${row.level.padEnd(6)}  ${via.padEnd(8)} ${row.r}`)
  }
} finally {
  await pool.query('DELETE FROM `crisis_alert` WHERE user_id = ?', [TEST_USER_ID])
  await pool.end()
}
