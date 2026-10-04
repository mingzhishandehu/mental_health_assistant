import type { Chunk, Document } from './types.js'

/**
 * 文档切分：把一篇 Document 切成若干个 Chunk。
 *
 * 为什么必须切：整篇文章拿去检索没有意义 ——
 * 短的文章是"命中了但不够聚焦"，长的文章是"要么撑爆上下文，要么稀释掉关键信息"。
 * 切分的目标不是"切得越小越好"，而是"让每一块自己是一个完整的语义单元"。
 *
 * 策略（逐级放宽）：
 *   ⓪ 标题处强制断块 —— 可选能力，默认关（原因见 splitOnHeading 的说明）
 *   ① 优先按段落切（空行分段，上一步 loader 已经保住）
 *   ② 某一段本身就超长 → 按中文句末标点拆成句子
 *   ③ 单句仍然超长（整段没有一个标点）→ 按字符硬切
 *
 * 最差情况下第三级一定兜得住，所以不存在"切不动"的输入。
 * 为什么不引入 LangChain：这套规则用 40 行就能写清楚，
 * 而递归字符切分器的默认分隔符是按英文设计的，中文场景要改的地方比写的还多。
 */

/** 单块目标长度上限。按字符数近似 token（中文约 1 字 ≈ 0.6~1 token） */
export const DEFAULT_CHUNK_SIZE = 400
/** 相邻块的重叠长度 */
export const DEFAULT_CHUNK_OVERLAP = 80

export interface ChunkOptions {
  chunkSize?: number
  overlap?: number
  /**
   * 是否在标题行处强制断块。
   *
   * 默认 **false**，这是实测数据定的：这个知识库的文章平均 313 字、
   * 一篇文章里就有 2~4 个小标题，开启后 20 篇被切成 62 块（平均 102 字、最短 36 字）——
   * 一篇文章本来是一个完整主题，硬按小标题拆成一堆百字碎块，检索到的片段反而不够回答问题。
   *
   * 什么时候该开：小节本身就有几百字的长文档（如操作手册、课程讲义），
   * 标题边界才真正等于主题边界。开启前先跑 scripts/rag-chunk-preview.ts 看块数变化。
   */
  splitOnHeading?: boolean
}

/** 中文句末标点：在这些符号后面断开，标点本身跟着前一句走 */
const SENTENCE_BOUNDARY = /(?<=[。！？!?；;])/

/** markdown 标题行。loader 已把 <h2> 和手写 ## 归一化成这种写法 */
const HEADING_LINE = /^#{1,6}\s/

/**
 * 超长段落降级展开。
 * 返回值里的每一项都保证 <= chunkSize（最后一级硬切兜底）。
 */
function explodeLongUnit(unit: string, chunkSize: number): string[] {
  if (unit.length <= chunkSize) return [unit]

  const sentences = unit
    .split(SENTENCE_BOUNDARY)
    .map((s) => s.trim())
    .filter(Boolean)

  const parts: string[] = []
  for (const sentence of sentences) {
    if (sentence.length <= chunkSize) {
      parts.push(sentence)
      continue
    }
    // 整段没有一个句末标点（例如从文档里拷来的长列表）：只能按字符硬切
    for (let i = 0; i < sentence.length; i += chunkSize) {
      parts.push(sentence.slice(i, i + chunkSize))
    }
  }
  return parts
}

/** 段落之间的分隔符。长度必须真实参与计算，不能按 1 个字符估 */
const SEPARATOR = '\n\n'

/**
 * 生成重叠前缀 —— 上一块尾部要带入下一块开头的内容。
 *
 * 优先按完整段落带（不破坏句子）；但如果最后一段本身就比 overlap 还长，
 * 段落级带不上，就退化成按字符切尾：宁可切断一个句子，也不要完全没有重叠。
 */
function makeOverlap(units: string[], overlap: number): string {
  const tail: string[] = []
  let size = 0
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i]
    if (size + unit.length > overlap) break
    tail.unshift(unit)
    size += unit.length
  }
  if (tail.length > 0) return tail.join(SEPARATOR)
  return units[units.length - 1].slice(-overlap)
}

/** 块的真实长度 = 重叠前缀 + 各单元 + 单元间分隔符 */
function blockLength(prefix: string, units: string[]): number {
  if (units.length === 0) return 0
  const body = units.reduce((sum, unit) => sum + unit.length, 0) + SEPARATOR.length * (units.length - 1)
  return prefix ? prefix.length + SEPARATOR.length + body : body
}

function joinBlock(prefix: string, units: string[]): string {
  const body = units.join(SEPARATOR)
  return prefix ? `${prefix}${SEPARATOR}${body}` : body
}

/**
 * 把一堆单元（段落或句子）贪心聚合成块，相邻块之间带尾部重叠。
 */
function packUnits(
  units: string[],
  chunkSize: number,
  overlap: number,
  splitOnHeading: boolean,
): string[] {
  const blocks: string[] = []
  let prefix = ''
  let current: string[] = []

  for (const unit of units) {
    // 标题：强制断块，并且**不带重叠**。
    // 标题本身是最强的边界信号，把上一块的尾巴拖进来，
    // 等于让两个主题重新挤回同一块里 —— 那断块就白断了。
    if (splitOnHeading && HEADING_LINE.test(unit) && current.length > 0) {
      blocks.push(joinBlock(prefix, current))
      prefix = ''
      current = []
    }

    if (current.length > 0 && blockLength(prefix, [...current, unit]) > chunkSize) {
      blocks.push(joinBlock(prefix, current))
      prefix = makeOverlap(current, overlap)
      current = []

      // 关键一步：如果重叠前缀 + 这个单元仍然超限，就放弃重叠。
      // 否则下一轮又是"当前块非空且超限"，会一直收块 —— 死循环。
      if (prefix.length + SEPARATOR.length + unit.length > chunkSize) prefix = ''
    }
    current.push(unit)
  }

  if (current.length > 0) blocks.push(joinBlock(prefix, current))
  return blocks
}

/** 把一篇文档切成若干 Chunk */
export function splitDocument(doc: Document, options: ChunkOptions = {}): Chunk[] {
  const chunkSize = Math.max(50, options.chunkSize ?? DEFAULT_CHUNK_SIZE)
  // 重叠不能超过半块：否则新块刚开张就超限，重叠会失控
  const overlap = Math.min(options.overlap ?? DEFAULT_CHUNK_OVERLAP, Math.floor(chunkSize / 2))
  const splitOnHeading = options.splitOnHeading ?? false

  const units = doc.content
    .split(/\n{2,}/)
    .map((unit) => unit.trim())
    .filter(Boolean)
    .flatMap((unit) => explodeLongUnit(unit, chunkSize))

  return packUnits(units, chunkSize, overlap, splitOnHeading).map((content, index) => ({
    id: `${doc.sourceType}-${doc.id}-${index}`,
    documentId: doc.id,
    index,
    content,
    title: doc.title,
    metadata: doc.metadata,
  }))
}
