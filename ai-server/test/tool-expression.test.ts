import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateExpression } from '../src/tools/expression.js'

/**
 * 表达式求值器的回归测试。
 *
 * 最后那组"安全性"是重点：算式是模型生成的字符串，
 * 一旦退化成 eval，这里每一条都会变成真正的远程代码执行。
 */

test('四则运算', () => {
  assert.equal(evaluateExpression('1+2'), 3)
  assert.equal(evaluateExpression('10-3'), 7)
  assert.equal(evaluateExpression('6*7'), 42)
  assert.equal(evaluateExpression('15/4'), 3.75)
})

test('优先级：乘除先于加减', () => {
  assert.equal(evaluateExpression('2+3*4'), 14)
  assert.equal(evaluateExpression('(2+3)*4'), 20)
  assert.equal(evaluateExpression('100/4/5'), 5)
  assert.equal(evaluateExpression('1+2*3-4/2'), 5)
})

test('一元正负号', () => {
  assert.equal(evaluateExpression('-5'), -5)
  assert.equal(evaluateExpression('3*-2'), -6)
  assert.equal(evaluateExpression('-(2+3)'), -5)
  assert.equal(evaluateExpression('--5'), 5)
  assert.equal(evaluateExpression('+7'), 7)
})

test('取模', () => {
  assert.equal(evaluateExpression('10%3'), 1)
  assert.equal(evaluateExpression('17%5'), 2)
})

test('浮点误差收口（不然 0.1+0.2 会给一长串 9）', () => {
  assert.equal(evaluateExpression('0.1+0.2'), 0.3)
  assert.equal(evaluateExpression('1.1*3'), 3.3)
})

test('容错全角符号和 × ÷', () => {
  assert.equal(evaluateExpression('（2＋3）×4'), 20)
  assert.equal(evaluateExpression('10 ÷ 4'), 2.5)
  assert.equal(evaluateExpression('  1  +  2  '), 3)
})

test('真实场景的算式', () => {
  assert.equal(evaluateExpression('(120+35)*0.8'), 124)
  assert.equal(evaluateExpression('218*0.15'), 32.7)
  assert.equal(evaluateExpression('1500/30'), 50)
})

test('除数为 0 要报错，不是静默给 Infinity', () => {
  assert.throws(() => evaluateExpression('1/0'), /除数不能为 0/)
  assert.throws(() => evaluateExpression('5%(2-2)'), /不能为 0/)
})

test('括号不匹配要报错', () => {
  assert.throws(() => evaluateExpression('(1+2'), /括号不匹配/)
  // 右括号多出来的情况，报的是"有多余的内容" —— 它确实就是多余字符，不是括号没配上
  assert.throws(() => evaluateExpression('1+2)'), /多余的内容/)
})

test('空算式要报错', () => {
  assert.throws(() => evaluateExpression('   '), /空的/)
})

test('数字之间夹空格要拒绝，不能静默算成别的', () => {
  // 去空格会把它变成 "1+23"，算出一个看起来正常但其实不对的结果
  assert.throws(() => evaluateExpression('1+2 3'), /空格/)
})

test('安全性：绝不执行代码', () => {
  // 这几条如果实现退化成 eval / new Function，就会真的跑起来 —— 那才是灾难
  assert.throws(() => evaluateExpression('process.exit(1)'), /不支持的字符/)
  assert.throws(() => evaluateExpression('require("fs")'), /不支持的字符/)
  assert.throws(() => evaluateExpression('1;console.log(2)'), /不支持的字符/)
  assert.throws(() => evaluateExpression('[1,2].length'), /不支持的字符/)
  assert.throws(() => evaluateExpression('globalThis'), /不支持的字符/)
  assert.throws(() => evaluateExpression('1+"a"'), /不支持的字符/)
})
