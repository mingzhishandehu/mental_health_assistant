import { query } from '../db.js'
import type { Document } from './types.js'

/**
 * 文档加载：把知识库里的原始文章读进内存，清洗成 Document。
 *
 * 这一层只解决两件事：
 *   1. 知识从哪来 —— knowledge_article 里 status = 1 的文章
 *   2. 读进来长什么样 —— 清掉标记的纯文本（保留标题结构）+ 一份溯源元数据
 *
 * 它刻意不做的事：不切分、不向量化、不写任何新表。
 * 加载阶段只产出内存里的数组，跑完就丢。
 */

/**
 * 只加载已发布文章：草稿（status = 0）和已下线的文章，
 * 不该被用户的提问检索到，否则等于把没审核的内容说了出去。
 * 这里没有复用 dataService 的 ARTICLE_SELECT —— 那是给前端页面用的
 * （要封面、阅读数、作者），字段一改就会连带影响 RAG。两个消费者，各写各的查询。
 */
const SELECT_ARTICLES = `
  SELECT a.id           AS id,
         a.title        AS title,
         a.content      AS content,
         a.tags         AS tags,
         a.published_at AS publishedAt,
         COALESCE(c.category_name, '') AS categoryName
  FROM knowledge_article a
  LEFT JOIN knowledge_category c ON c.id = a.category_id
  WHERE a.status = 1
    AND a.content IS NOT NULL
    AND a.content <> ''
`

interface ArticleRow {
  id: number
  title: string
  content: string
  tags: string | null
  publishedAt: string | null
  categoryName: string
}

/* ------------------------------------------------------------------ *
 * 清洗规则
 * ------------------------------------------------------------------ */

/**
 * 行内标签：删掉标签本身、保留文字，不产生换行。
 *
 * 关键设计：这里只枚举**行内**标签（少数、且很少变），其余标签一律按块级处理。
 * 反过来的写法（枚举块级白名单）在编辑器换标签时会**静默失效**：
 * 新标签不匹配白名单，就被当行内删掉、不留换行，前后文字直接粘在一起。
 *
 * 两种错误不对称：
 *   - 多一个换行 → 只是噪声，无所谓
 *   - 文字粘连   → 信息损失，不可逆
 * 所以未知的东西必须落到"可容忍"的那一侧。
 */
const INLINE_TAG =
  /<\/?(?:strong|b|em|i|u|s|del|ins|mark|small|big|a|code|kbd|samp|var|span|abbr|cite|q|sub|sup|time|label|font)\b[^>]*>/gi

/** HTML 标题单独提取，转成 markdown 标题（见 cleanContent 第 2 步） */
const HEADING_TAG = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi

/** 其余任意标签，一律换行 */
const ANY_TAG = /<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi

/**
 * 已登记的块级标签 —— 只用于**诊断**，不影响处理方式
 * （未知标签和块级标签一样都转换行）。
 * 记录的意义是：编辑器的输出格式哪天变了，日志当天就能看见，
 * 而不是几周之后从"检索效果好像变差了"倒推回来。
 */
const KNOWN_BLOCK_TAGS = new Set([
  'p', 'div', 'br', 'hr', 'img', 'video', 'audio', 'source',
  'li', 'ul', 'ol', 'dl', 'dt', 'dd',
  'section', 'article', 'blockquote', 'pre', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'header', 'footer', 'aside', 'nav', 'main', 'address', 'details', 'summary',
  'form', 'fieldset', 'legend', 'center',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
])

/** 常见的 HTML 实体，不还原的话 "&nbsp;" 会被当成正常文字算进语义 */
const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&mdash;': '—',
  '&hellip;': '…',
}

/** 清洗诊断报告：只收集问题，不抛异常 */
export interface CleanupReport {
  /** 遇到的不在登记名单里的标签名 */
  unknownTags: Set<string>
  /** 清洗后仍残留的标签数，正常应为 0 */
  leftoverTags: number
}

export function createCleanupReport(): CleanupReport {
  return { unknownTags: new Set(), leftoverTags: 0 }
}

/**
 * 把库里的正文清成纯文本。实测数据格式并不统一：
 *   - 一部分文章由富文本编辑器写入，正文是 <h2>/<p>/<strong> 组成的 HTML
 *   - 另一部分是手工写的 markdown（## 标题、** 加粗、- 列表）
 * 两种都在这里归一化。
 *
 * 关键在标签的处理：块级换成换行而不是直接删。
 * 如果无脑删掉所有标签，整篇文章会粘成没有断句的一大坨，
 * 下一步按长度切分时就会从句子中间切断。
 */
export function cleanContent(raw: string, report?: CleanupReport): string {
  let text = raw.replace(/\r\n/g, '\n')

  // 1. 注释与 script/style 连内容一起删
  //    （这是唯一"该丢内容"的场景：版式与脚本残留不该进语料）
  text = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')

  // 2. HTML 标题 → markdown 标题。
  //    标题是天然的主题边界：下一步切分要靠它，送给模型时也能说明"这段在讲什么"。
  //    两种来源（富文本 <h2> / 手写 ##）在这里被归一化成同一种写法。
  text = text.replace(
    HEADING_TAG,
    (_match, level: string, inner: string) => `\n\n${'#'.repeat(Number(level))} ${inner.trim()}\n\n`,
  )

  // 3. 行内标签：删标签、留文字，不产生换行
  text = text.replace(INLINE_TAG, '')

  // 4. 其余标签（含没见过的）一律换行；不认识的同时记进报告。
  //    处理方式完全一样，记录只为让"格式变了"这件事可见。
  text = text.replace(ANY_TAG, (_match, name: string) => {
    const tag = String(name).toLowerCase()
    if (!KNOWN_BLOCK_TAGS.has(tag)) report?.unknownTags.add(tag)
    return '\n'
  })

  // 5. 还原 HTML 实体
  text = text.replace(/&[a-z#0-9]+;/gi, (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? entity)

  // 6. markdown 收紧：标题记号保留，加粗/斜体的记号去掉。
  //    顺序不能反 —— 必须先处理 ** 再处理单个 *，
  //    否则 **粗体** 会被单星规则切掉头尾各一个星号，剩下 *粗体*
  text = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  // 7. 自检：走到这里不该再有标签，有就是兜底规则漏了
  if (report) {
    const leftover = text.match(/<[^>]+>/g)
    if (leftover) report.leftoverTags += leftover.length
  }

  return text
}

/** 库里 tags 是逗号分隔的字符串，拆成数组方便后面按分类/标签过滤 */
function parseTags(raw: string | null): string[] {
  return (raw ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
}

function toDocument(row: ArticleRow, report?: CleanupReport): Document {
  return {
    id: row.id,
    sourceType: 'article',
    title: row.title ?? '',
    content: cleanContent(row.content ?? '', report),
    metadata: {
      categoryName: row.categoryName,
      tags: parseTags(row.tags),
      publishedAt: row.publishedAt,
    },
  }
}

/**
 * 把清洗过程中的异常暴露出来。
 *
 * 这两类问题都不是"错误"，不会抛异常 —— 恰恰因为它不报错，才更要说出来：
 * 静默的格式变化会一路带到 embedding 和检索，等发现时已经查不出是哪一步坏的。
 */
function reportCleanup(report: CleanupReport, scope: string) {
  if (report.unknownTags.size > 0) {
    console.warn(
      `[rag] ${scope}：清洗遇到未登记标签 ${[...report.unknownTags].join(', ')}` +
      `（已按块级处理，请确认编辑器输出格式是否变化）`,
    )
  }
  if (report.leftoverTags > 0) {
    console.warn(`[rag] ${scope}：清洗后仍残留 ${report.leftoverTags} 处标签，检查兜底规则`)
  }
}

/** 全量加载：建立索引时调用一次 */
export async function loadAllDocuments(): Promise<Document[]> {
  const rows = await query<ArticleRow>(`${SELECT_ARTICLES} ORDER BY a.id`)

  const report = createCleanupReport()
  // 清洗后正文变空的（例如正文只有符号的脏数据）直接丢掉，
  // 否则会在下一步切出空片段，检索时命中一堆没有意义的空内容
  const docs = rows.map((row) => toDocument(row, report)).filter((doc) => doc.content.length > 0)

  reportCleanup(report, `加载 ${docs.length} 篇文章`)
  return docs
}

/** 按 id 加载：留给将来"编辑文章后只重建这一篇索引"用 */
export async function loadDocumentsByIds(ids: number[]): Promise<Document[]> {
  const validIds = ids.filter((id) => Number.isSafeInteger(id) && id > 0)
  // 空数组会让 SQL 变成 IN ()，直接语法报错，提前返回
  if (validIds.length === 0) return []

  // 只拼问号、值走参数数组：这样仍是预编译语句，不会被注入
  const placeholders = validIds.map(() => '?').join(',')
  const rows = await query<ArticleRow>(
    `${SELECT_ARTICLES} AND a.id IN (${placeholders}) ORDER BY a.id`,
    validIds,
  )

  const report = createCleanupReport()
  const docs = rows.map((row) => toDocument(row, report)).filter((doc) => doc.content.length > 0)

  reportCleanup(report, `按 id 加载 ${docs.length} 篇文章`)
  return docs
}
