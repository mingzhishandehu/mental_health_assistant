import { evaluateExpression } from './expression.js'
import type { Tool } from './types.js'

/**
 * 计算工具。
 *
 * 存在的理由很实在：**模型心算多位数会出错**。它算 218 × 0.15 往往能给你一个
 * 看起来像那么回事但就是不对的数 —— 而且错得很隐蔽，用户不会去验算。
 */
export const calculateTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'calculate',
      description: [
        '做数学计算，支持加减乘除、括号和取模。',
        '当回答需要精确的数值结果时使用 —— 尤其是多位数的运算，你心算容易出错。',
        '能一眼看出的简单运算不必调用。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: '要计算的算式，例如 "(120+35)*0.8"、"1500/30"、"218*0.15"',
          },
        },
        required: ['expression'],
      },
    },
  },

  async execute(args) {
    const expression = String(args.expression ?? '').trim()
    if (!expression) return '没有给出要计算的算式。'

    try {
      const value = evaluateExpression(expression)
      return `${expression} = ${value}`
    } catch (error) {
      // 错误信息原样回给模型 —— 它多半是算式写错了，看到人话就能自己改一版重试
      return `算不了「${expression}」：${error instanceof Error ? error.message : String(error)}`
    }
  },
}
