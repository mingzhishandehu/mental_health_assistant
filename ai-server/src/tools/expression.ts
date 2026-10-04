/**
 * 一个只做四则运算的表达式求值器。
 *
 * **为什么不用 eval / new Function**：
 * 算式是**模型生成的字符串**。直接丢给 `eval` 等于把任意代码执行权交出去 ——
 * 一句提示注入就能让它去 `process.exit()`、读环境变量、或者发一个网络请求。
 * 工具的参数来自于模型，而模型是可以被用户的话影响的，这条链路不能开。
 *
 * 这里用递归下降自己解析：能接受的语法就这么多，多一个字符都直接报错。
 * 顺带还能给出人话的错误（"括号不匹配""看不懂这个字符"），比 eval 抛的语法错误有用。
 */

/** 把模型偶尔会写出来的全角符号、数学符号归一化 */
function normalize(input: string): string {
  // 先查一次再动手去空格：数字中间夹空格是**有歧义的** ——
  // "1+2 3" 去掉空格会变成 "1+23"，静默算成另一个式子。
  // 算错一个数比报一句错危险得多，所以这里宁可拒绝。
  if (/\d\s+\d/.test(input)) {
    throw new Error('数字之间不要有空格，容易被看错')
  }

  return input
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/[×✕xX]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[＋]/g, '+')
    .replace(/[－—–]/g, '-')
    .replace(/[％]/g, '%')
    .replace(/\s+/g, '')
}

function tokenize(input: string): string[] {
  const text = normalize(input)
  const tokens: string[] = []
  let index = 0

  while (index < text.length) {
    const char = text[index]

    if (/[0-9.]/.test(char)) {
      let number = ''
      while (index < text.length && /[0-9.]/.test(text[index])) number += text[index++]
      if ((number.match(/\./g) ?? []).length > 1) {
        throw new Error(`「${number}」不是合法的数字`)
      }
      tokens.push(number)
      continue
    }

    if ('+-*/%()'.includes(char)) {
      tokens.push(char)
      index++
      continue
    }

    throw new Error(`算式里出现了不支持的字符「${char}」`)
  }

  return tokens
}

/**
 * 计算一个四则运算表达式，返回数值。
 * 语法不支持时报错（错误信息是给模型看的人话）。
 */
export function evaluateExpression(input: string): number {
  const tokens = tokenize(input)
  if (tokens.length === 0) throw new Error('算式是空的')

  let position = 0
  const peek = () => tokens[position]
  const take = () => tokens[position++]

  // 加减（优先级最低，最先解析）
  function parseSum(): number {
    let value = parseProduct()
    for (;;) {
      if (peek() === '+') {
        take()
        value += parseProduct()
      } else if (peek() === '-') {
        take()
        value -= parseProduct()
      } else {
        return value
      }
    }
  }

  // 乘除取模
  function parseProduct(): number {
    let value = parseUnary()
    for (;;) {
      const operator = peek()
      if (operator === '*') {
        take()
        value *= parseUnary()
      } else if (operator === '/') {
        take()
        const divisor = parseUnary()
        if (divisor === 0) throw new Error('除数不能为 0')
        value /= divisor
      } else if (operator === '%') {
        take()
        const divisor = parseUnary()
        if (divisor === 0) throw new Error('取模的除数不能为 0')
        value %= divisor
      } else {
        return value
      }
    }
  }

  // 括号、一元正负号、数字（优先级最高）
  function parseUnary(): number {
    const token = take()
    if (token === undefined) throw new Error('算式不完整')
    if (token === '-') return -parseUnary()
    if (token === '+') return parseUnary()

    if (token === '(') {
      const value = parseSum()
      if (take() !== ')') throw new Error('括号不匹配')
      return value
    }

    const number = Number(token)
    if (!Number.isFinite(number)) throw new Error(`看不懂「${token}」`)
    return number
  }

  const result = parseSum()
  if (position < tokens.length) {
    throw new Error(`算式里有多余的内容「${tokens.slice(position).join(' ')}」`)
  }
  if (!Number.isFinite(result)) throw new Error('计算结果不是有效数字')

  // 浮点误差收一下：0.1 + 0.2 应该给 0.3，而不是 0.30000000000000004
  return Number(result.toPrecision(12))
}
