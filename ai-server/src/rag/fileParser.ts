import fs from 'node:fs/promises'
import path from 'node:path'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'

/**
 * 文件解析：把 PDF / Word 转成纯文本。
 *
 * 这是"上传文档进知识库"链路的第一环 —— 产出纯文本之后，
 * 走的是和知识库文章**完全一样**的清洗 → 切分 → 编码 → 存的管线。
 * 所以这一步只负责把各种文件格式抹平成文本，别的一概不管。
 */

export type SupportedFormat = 'pdf' | 'docx'

export interface ParsedFile {
  format: SupportedFormat
  text: string
  /** 解析出的字符数 */
  length: number
  /** PDF 的页数（其他格式没有） */
  pages?: number
  /**
   * 提醒，不是错误。
   * 最典型的一种：中文 PDF 如果字体缺少 ToUnicode 映射（或本身就是扫描件），
   * 常规文本提取会一个字都拿不到 —— 这种"成功但空"必须说出来，
   * 否则会静默地往知识库里灌一篇空文档，等到检索不出东西才回头找原因。
   */
  warnings: string[]
}

/** 提取出来的文字少于这个数，基本可以判定这次解析没成功 */
const SUSPICIOUS_LENGTH = 50

/** 允许上传的扩展名 */
export const SUPPORTED_EXTENSIONS = ['.pdf', '.docx']

export function detectFormat(fileName: string): SupportedFormat | null {
  const ext = path.extname(fileName).toLowerCase()
  if (ext === '.pdf') return 'pdf'
  if (ext === '.docx') return 'docx'
  return null
}

export async function parseFile(filePath: string, originalName: string): Promise<ParsedFile> {
  const format = detectFormat(originalName)
  if (!format) {
    throw new Error(
      `不支持的文件类型「${path.extname(originalName) || '无扩展名'}」，目前只支持 ${SUPPORTED_EXTENSIONS.join(' / ')}`,
    )
  }

  const warnings: string[] = []
  let raw = ''
  let pages: number | undefined

  if (format === 'pdf') {
    // pdf-parse 2.x 的用法：构造时就把数据给它，然后调 getText()
    const parser = new PDFParse({ data: await fs.readFile(filePath) })
    try {
      // pageJoiner 默认是 "\n-- page_number of total_number --"，
      // 会往每页末尾塞一行 "-- 1 of 3 --"，这种页码标记进了语料纯属噪声，关掉
      const result = await parser.getText({ pageJoiner: '' })
      raw = result.text ?? ''
      pages = result.pages?.length ?? 0
      if (pages > 1 && raw.trim().length < SUSPICIOUS_LENGTH) {
        warnings.push(`${pages} 页的 PDF 却只提取到几个字符，优先怀疑字体或扫描件问题`)
      }
    } finally {
      // 必须销毁：pdfjs 的 worker 不释放会一直占着，连跑几次进程就卡死了
      await parser.destroy()
    }
  } else {
    // mammoth 也能输出 HTML，但这里只要纯文本，后面的清洗管线会统一处理
    const result = await mammoth.extractRawText({ path: filePath })
    raw = result.value ?? ''
  }

  const text = normalize(raw)
  if (text.length < SUSPICIOUS_LENGTH) {
    warnings.push(
      `只提取到 ${text.length} 个字符。如果这份文档本身内容不少，` +
      `常见原因是中文 PDF 字体缺少 ToUnicode 映射、或它是扫描件 —— 这两种情况需要走 OCR，常规提取拿不到文字。`,
    )
  }

  return { format, text, length: text.length, pages, warnings }
}

/** 统一空白：解析出来的文本常带大量不规则空行 */
function normalize(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
