import dotenv from 'dotenv'
import path from 'node:path'

// .env 仅用于本地开发；容器、云平台和进程管理器注入的环境变量优先。
// 这样同一份镜像可以在不同环境复用，密钥也不会被工作目录里的 .env 意外覆盖。
dotenv.config()

export function validateJwtSecret(secret: string | undefined): string {
  const value = secret?.trim()
  if (!value || value === 'change-this-jwt-secret-in-production' || value.length < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 random characters')
  }
  return value
}

const jwtSecret = validateJwtSecret(process.env.JWT_SECRET)

function validateDatabasePassword(password: string | undefined): string {
  const value = password?.trim() ?? ''
  if (process.env.NODE_ENV === 'production' && !value) {
    throw new Error('DB_PASSWORD must be configured in production')
  }
  return value
}

/** 全局配置，全部支持环境变量覆盖（与原 Java 版 application.yml 对齐） */
export const config = {
  port: Number(process.env.SERVER_PORT || 1236),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME || 'mental_health_assistant',
    user: process.env.DB_USER || 'root',
    password: validateDatabasePassword(process.env.DB_PASSWORD),
  },
  jwt: {
    secret: jwtSecret,
    /** 毫秒，默认 24h */
    expiration: Number(process.env.JWT_EXPIRATION || 86400000),
    issuer: 'mental-health-assistant',
    header: 'authorization',
    tokenPrefix: 'Bearer ',
  },
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  uploadDir: path.resolve(process.env.UPLOAD_DIR || 'uploads'),
  ai: {
    enabled: process.env.AI_ENABLED === 'true',
    baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com',
    model: process.env.AI_MODEL || 'deepseek-flash',
    apiKey: process.env.AI_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.SILICONFLOW_API_KEY || '',
  },
  /**
   * RAG 向量化配置，刻意和上面的 ai 分开。
   * embedding 模型和对话模型是两种模型、两个接口（/embeddings vs /chat/completions），
   * 而且大概率不是同一家服务商 —— DeepSeek 就没有 embedding 接口。
   */
  embedding: {
    baseUrl: process.env.EMBEDDING_BASE_URL || 'https://api.siliconflow.cn/v1',
    // 默认用 4B：实测比 8B 快 20 倍、波动更小，语义区分度还更好（见 .env 里的对比记录）
    model: process.env.EMBEDDING_MODEL || 'Qwen/Qwen3-Embedding-4B',
    apiKey: process.env.EMBEDDING_API_KEY || '',
  },
  /**
   * RAG 重排配置。默认复用 embedding 那一家的地址和 key（同一家服务商），
   * 将来 rerank 换成别家，单独配 RERANK_BASE_URL / RERANK_API_KEY 就行。
   */
  rerank: {
    baseUrl: process.env.RERANK_BASE_URL || process.env.EMBEDDING_BASE_URL || 'https://api.siliconflow.cn/v1',
    model: process.env.RERANK_MODEL || 'Qwen/Qwen3-Reranker-8B',
    apiKey: process.env.RERANK_API_KEY || process.env.EMBEDDING_API_KEY || '',
  },
  /**
   * 查询改写用的对话模型。刻意用便宜的小模型 ——
   * 这个任务只是"把省略句补完整"，不需要推理能力，快和便宜比聪明更重要。
   * 默认复用 embedding 那家的 key；想换成别的对话模型就配 REWRITE_* 覆盖。
   */
  rewrite: {
    baseUrl: process.env.REWRITE_BASE_URL || process.env.EMBEDDING_BASE_URL || 'https://api.siliconflow.cn/v1',
    // 实测 Qwen3.5-4B/9B 会 60s 超时，Ling-mini-2.0 只要 0.5s，所以默认用它
    model: process.env.REWRITE_MODEL || 'inclusionAI/Ling-mini-2.0',
    apiKey: process.env.REWRITE_API_KEY || process.env.EMBEDDING_API_KEY || '',
    /**
     * 构造检索查询的策略：
     *   'concat' —— 把最近几轮对话直接拼进查询（默认）
     *   'llm'    —— 让模型补全指代
     *
     * 默认 concat 是实测定的：同一段对话里，LLM 改写把"它"解成了"工作压力"而跑偏，
     * 拼接却准确命中，而且分数更高。详见 queryBuilder.ts 顶部的对比数据。
     */
    strategy: process.env.REWRITE_STRATEGY === 'llm' ? 'llm' : 'concat',
  },
  /**
   * 长期记忆的抽取模型。和查询改写一样，属于"读一句话、吐结构化结果"的小任务，
   * 所以默认复用 rewrite 那套配置（同一个小模型足够），要单独换再配 MEMORY_* 覆盖。
   */
  memory: {
    baseUrl:
      process.env.MEMORY_BASE_URL ||
      process.env.REWRITE_BASE_URL ||
      process.env.EMBEDDING_BASE_URL ||
      'https://api.siliconflow.cn/v1',
    model: process.env.MEMORY_MODEL || process.env.REWRITE_MODEL || 'inclusionAI/Ling-mini-2.0',
    apiKey:
      process.env.MEMORY_API_KEY || process.env.REWRITE_API_KEY || process.env.EMBEDDING_API_KEY || '',
    /**
     * 写入门槛（事件轨）。
     *
     * **试过降到 0.15，失败了，又改回来。** 起因是一个真实的质疑：
     * 分数是模型给的、会飘，同一句话这次 0.29 下次 0.31，就成了"存"与"不存"的
     * 天壤之别，而这两个数在语义上毫无区别。
     *
     * 当时的想法是把门槛压低，让边界抖动只影响"排在前面还是后面"。
     * 实测证明这个思路是错的：门槛一低，"你能给我一些建议吗"这种纯提问
     * 也被记了下来（而且拿到 0.5 分，比门槛高得多），直接污染语义轨。
     *
     * 抖动本身消不掉（任何硬门槛都有边界，这是用离散决策处理连续量的固有代价），
     * 但两边的代价不对称 —— 漏掉的记忆下次再提还有机会补上，
     * 放进来的垃圾却是永久污染。所以门槛宁可高一点。
     */
    minScore: Number(process.env.MEMORY_MIN_SCORE || 0.3),
    /**
     * 归纳门槛（语义轨）。**比写入高**。
     *
     * 两条轨的定位不同，门槛就该不同：
     *   事件轨是"保真记录"（发生过什么）—— 0.3 就留
     *   语义轨是"对这个人的认识"—— 只有 0.4 以上的事件才参与归纳，
     *   免得"说不准有没有用"那一档把认知带偏
     */
    beliefMinScore: Number(process.env.MEMORY_BELIEF_MIN_SCORE || 0.4),
    /**
     * 是否启用长期记忆。默认开；排查"是不是记忆把回答搞坏了"时可以一键关掉，
     * 退回完全不带记忆、也不写记忆的对话。
     */
    enabled: process.env.MEMORY_ENABLED !== 'false',
  },
  rag: {
    /**
     * 是否让对话引用知识库。
     * 默认开；排查"是不是 RAG 把回答搞坏了"时可以一键关掉，退回纯模型回答。
     * 注意：它只作用于真实模型 —— 演示模式的固定回复不读上下文，检索纯属浪费额度和时间。
     */
    enabled: process.env.RAG_ENABLED !== 'false',
  },
  admin: {
    init: (process.env.ADMIN_INIT || 'true') === 'true',
    username: process.env.ADMIN_USERNAME || 'admin',
    password: process.env.ADMIN_PASSWORD?.trim() || '',
  },
}
