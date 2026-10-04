import { calculateTool } from './calculate.js'
import { getCurrentTimeTool } from './getCurrentTime.js'
import { getWeatherTool } from './getWeather.js'
import { recallUserMemoryTool } from './recallUserMemory.js'
import type { Tool, ToolContext, ToolDefinition } from './types.js'

/**
 * 工具注册表。
 *
 * 加新工具只需要在下面这个数组里加一项 ——
 * 拼请求、执行、日志这些地方都不用动。
 */
const TOOLS: Tool[] = [
  /** 关于"这个人"的 —— 系统自己的数据 */
  recallUserMemoryTool,
  /** 关于"当下"的 —— 模型自己拿不到的信息 */
  getCurrentTimeTool,
  getWeatherTool,
  /** 纯计算 —— 补模型心算不准的短板 */
  calculateTool,
]

/** 给模型看的工具清单；空的时候返回 undefined，请求里就不带 tools 字段 */
export function toolDefinitions(): ToolDefinition[] | undefined {
  return TOOLS.length > 0 ? TOOLS.map((tool) => tool.definition) : undefined
}

/**
 * 按名字执行工具，返回一段给模型看的文本。
 *
 * 这里刻意**不抛异常**：找不到工具、参数不合法、执行出错，
 * 全都返回一句人话。理由和 types.ts 里说的一样 ——
 * 模型需要知道"这次没查到"，才能给出得体的回应；
 * 抛出去被上层吞掉的话，它就分不清"确实没有"和"工具坏了"。
 */
export async function executeTool(
  name: string,
  rawArguments: string,
  context: ToolContext,
): Promise<string> {
  const tool = TOOLS.find((item) => item.definition.function.name === name)
  if (!tool) {
    console.warn(`[tool] 模型要求调用不存在的工具: ${name}`)
    return `没有名为「${name}」的工具。`
  }

  // 参数是模型拼出来的 JSON 字符串，不保证合法 ——
  // 空字符串是常见情况（无参数调用），解析失败则要当场说清楚
  let args: Record<string, unknown> = {}
  if (rawArguments?.trim()) {
    try {
      const parsed = JSON.parse(rawArguments) as unknown
      if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>
    } catch {
      console.warn(`[tool] ${name} 的参数不是合法 JSON: ${rawArguments.slice(0, 120)}`)
      return `调用「${name}」失败：参数格式不正确。`
    }
  }

  try {
    return await tool.execute(args, context)
  } catch (error) {
    console.warn(
      `[tool] ${name} 执行出错: ${error instanceof Error ? error.message : String(error)}`,
    )
    return `调用「${name}」时出错了，没能取到信息。`
  }
}
