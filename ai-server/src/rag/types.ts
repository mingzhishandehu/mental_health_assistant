/**
 * RAG 全链路共享的数据结构。
 *
 * 为什么单独放一个文件，而不是写在 documentLoader 里：
 * 后面 chunker / embedding / retriever 都要用到 Document，
 * 如果定义在加载器里，那些模块就得从"加载器"里 import 类型 —— 依赖方向反了。
 * 契约放中间，两边都依赖它，谁都不依赖谁。
 */

/**
 * 知识源类型。
 *   'article'  —— 知识库文章（管理端 CMS 里写的内容）
 *   'document' —— 管理员上传的 PDF / Word
 * 两个源的 id 会在不同的表里重复（都有 id=1），所以必须靠它一起标识。
 * 名字和 rag_chunk.source_type 列保持一致。
 */
export type SourceType = 'article' | 'document'

/** 一个待处理的原始文档 */
export interface Document {
  /** 来源主键：article 是 knowledge_article.id，document 是 knowledge_document.id */
  id: number
  /** 来源类型，和 id 一起构成唯一标识 */
  sourceType: SourceType
  /** 文章标题。检索结果展示、回答里标注引用来源时用 */
  title: string
  /** 清洗后的正文纯文本（已去掉 markdown 标记），可直接进入切片 */
  content: string
  /** 溯源元数据：让回答能说清楚"这条知识出自哪篇、属于哪个分类" */
  metadata: DocumentMetadata
}

/**
 * 切分后的知识片段 —— RAG 里真正参与检索的最小单元。
 *
 * 注意 metadata 是从 Document 整个复制过来的（冗余存储）。
 * 看着像重复，但检索时手里只有 chunk：如果不带溯源信息，
 * 想显示"这条出自哪篇文章"就得再回查一次文章表。宁可在写库时多存一份。
 */
export interface Chunk {
  /** 全局唯一，形如 "article-11-3"，同时充当写向量库时的去重键 */
  id: string
  /** 来源文章 id，对应知识库里的 knowledge_article.id */
  documentId: number
  /** 块在文章内的序号，从 0 开始。溯源时用来回看上下文 */
  index: number
  /** 片段正文 */
  content: string
  /** 文章标题，检索结果展示、回答里标引用时用 */
  title: string
  /** 从 Document 复制过来的溯源信息 */
  metadata: DocumentMetadata
}

export interface DocumentMetadata {
  /** 分类名，LEFT JOIN 没匹配到时为 '' */
  categoryName: string
  /** 已从 "a,b,c" 拆成数组 */
  tags: string[]
  /** "YYYY-MM-DD HH:mm:ss"；连接池开了 dateStrings，拿到的直接是字符串 */
  publishedAt: string | null
}
