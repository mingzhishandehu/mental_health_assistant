/**
 * 开发期验证脚本：直接跑一遍每个工具，看返回对不对。
 *
 * 跑法（在 ai-server 目录下）：npx tsx scripts/tools-preview.ts
 *
 * 这是**工具层**验证 —— 确定性、每次都该一样。
 * 至于"模型会不会在合适的时机调用它们"，那是另一回事，见 tool-calling-preview.ts。
 */
import { pool } from '../src/db.js'
import { executeTool, toolDefinitions } from '../src/tools/registry.js'

const CONTEXT = { userId: 1, conversationId: 'tools-preview' }

/** 一项一项跑，行首标注这条在验什么 */
const CASES: Array<{ note: string; tool: string; args: string }> = [
  // ---- 日期时间 ----
  { note: '当前时间', tool: 'get_current_time', args: '{}' },
  { note: '某天是周几、距今多久', tool: 'get_current_time', args: '{"date":"2026-12-31"}' },
  { note: '过去的日期', tool: 'get_current_time', args: '{"date":"2026-01-01"}' },
  { note: '日期格式不对', tool: 'get_current_time', args: '{"date":"下周三"}' },
  { note: '不存在的日期', tool: 'get_current_time', args: '{"date":"2026-02-30"}' },

  // ---- 计算 ----
  { note: '带括号的算式', tool: 'calculate', args: '{"expression":"(120+35)*0.8"}' },
  { note: '百分比', tool: 'calculate', args: '{"expression":"218*0.15"}' },
  { note: '全角符号容错', tool: 'calculate', args: '{"expression":"（2＋3）×4"}' },
  { note: '除数为 0', tool: 'calculate', args: '{"expression":"1/0"}' },
  { note: '注入尝试（必须拒绝）', tool: 'calculate', args: '{"expression":"process.exit(1)"}' },

  // ---- 天气 ----
  { note: '中文城市名', tool: 'get_weather', args: '{"city":"北京"}' },
  { note: '带预报', tool: 'get_weather', args: '{"city":"上海","days":3}' },
  { note: '不存在的城市', tool: 'get_weather', args: '{"city":"阿斯嘉特"}' },
  { note: '缺参数', tool: 'get_weather', args: '{}' },

  // ---- 记忆 ----
  { note: '查记忆（当前库里是空的）', tool: 'recall_user_memory', args: '{}' },
  { note: '不存在的分类', tool: 'recall_user_memory', args: '{"category":"不存在"}' },

  // ---- 边界 ----
  { note: '不存在的工具', tool: 'no_such_tool', args: '{}' },
  { note: '参数不是合法 JSON', tool: 'calculate', args: '{坏掉的' },
]

console.log(`已注册 ${toolDefinitions()?.length ?? 0} 个工具：`)
for (const definition of toolDefinitions() ?? []) {
  console.log(`  ${definition.function.name}`)
}
console.log('')

try {
  for (const testCase of CASES) {
    console.log(`── ${testCase.note}`)
    console.log(`   ${testCase.tool}(${testCase.args})`)
    const output = await executeTool(testCase.tool, testCase.args, CONTEXT)
    for (const line of output.split('\n')) console.log(`   → ${line}`)
    console.log('')
  }
} finally {
  // recall_user_memory 会走数据库连接池，不关的话进程跑完了也不退出
  await pool.end()
}
