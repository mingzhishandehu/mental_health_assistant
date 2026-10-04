import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanContent, createCleanupReport } from '../src/rag/documentLoader.js'

/**
 * 文档清洗的回归测试。
 * 刻意不连数据库：全部用固定样本字符串，这样 npm test 在任何机器上都能跑。
 */

test('块级标签转成换行，前后文字不粘连', () => {
  assert.equal(cleanContent('<p>第一段</p><p>第二段</p>'), '第一段\n\n第二段')
})

test('行内标签只删标签本身，文字全部保留', () => {
  assert.equal(cleanContent('<p>a<strong>重点</strong>b<em>强调</em>c</p>'), 'a重点b强调c')
})

test('未登记的标签按块级处理（留换行），并记进诊断报告', () => {
  const report = createCleanupReport()
  // 用编辑器私有标签做样本：真实环境里新标签多半长这样，而不是标准的 <figure>
  const out = cleanContent('<p>前</p><mp-common-video>x</mp-common-video><p>后</p>', report)

  // 关键：即使不认识，也要换行 —— 宁可多一个换行，也不能让"前"和"后"粘起来
  assert.equal(out, '前\n\nx\n\n后')
  assert.deepEqual([...report.unknownTags], ['mp-common-video'])
})

test('已登记的块级标签不会误报为未知', () => {
  const report = createCleanupReport()
  cleanContent('<div><p>a</p><ul><li>b</li></ul><figure>c</figure><img src="x.png"></div>', report)
  assert.deepEqual([...report.unknownTags], [])
})

test('HTML 标题归一化成 markdown 标题', () => {
  assert.equal(cleanContent('<h2>先允许自己感到焦虑</h2><p>正文</p>'), '## 先允许自己感到焦虑\n\n正文')
})

test('标题里嵌的行内标签也会被处理掉', () => {
  assert.equal(cleanContent('<h2><strong>重点</strong>标题</h2>'), '## 重点标题')
})

test('手写的 markdown 标题保持原样（两种来源归一化后写法一致）', () => {
  assert.equal(cleanContent('## 时长：20 分钟或 90 分钟\n\n正文'), '## 时长：20 分钟或 90 分钟\n\n正文')
})

test('HTML 实体被还原', () => {
  assert.equal(cleanContent('<p>a&nbsp;b &amp; c&ldquo;引号&rdquo;</p>'), 'a b & c“引号”')
})

test('script / style 连内容一起删除', () => {
  assert.equal(cleanContent('<p>前</p><script>alert(1)</script><style>.a{}</style><p>后</p>'), '前\n\n后')
})

test('HTML 注释被删除', () => {
  assert.equal(cleanContent('<p>前</p><!-- 这是注释 --><p>后</p>'), '前\n\n后')
})

test('清洗后不残留任何标签，报告里 leftoverTags 为 0', () => {
  const report = createCleanupReport()
  const out = cleanContent(
    '<div><h2>标题</h2><p>正文<strong>重点</strong></p><ul><li>一</li><li>二</li></ul></div>',
    report,
  )
  assert.equal(report.leftoverTags, 0)
  assert.equal(/<[^>]+>/.test(out), false)
})

test('连续空行折叠成空行，不产生多余空白', () => {
  assert.equal(cleanContent('<p>a</p>\n\n\n\n<p>b</p>'), 'a\n\nb')
})

test('markdown 加粗记号被去掉，标题记号保留', () => {
  assert.equal(cleanContent('## 标题\n\n这是**重点**内容'), '## 标题\n\n这是重点内容')
})
