# ai-server —— AI 心理健康助手 Node.js 后端

原 Spring Boot 后端的 Node.js 等价实现：**Express + TypeScript + MySQL（mysql2）**。
接口路径、请求/响应格式（Result 包装、错误码）、JWT 协议、SSE 流式协议均与 Java 版保持一致，
前端 `ai-vue` 无需任何修改即可对接（vite 代理目标同为 `localhost:1236`）。

## 快速开始

```bash
npm install
npm run dev        # tsx watch 热重载，监听 1236
```

前置条件：本地 MySQL 已启动。**建库用本项目自带的 `sql/schema.sql`**（幂等，一次建齐 12 张表）：

```bash
mysql -u <用户名> -p -e "CREATE DATABASE IF NOT EXISTS mental_health_assistant DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u <用户名> -p mental_health_assistant < sql/schema.sql
```

首次启动前复制 `.env.example` 为 `.env` 并填写（`JWT_SECRET` 必填且 ≥32 位随机字符，缺失或太短会拒绝启动）。

生产部署必须通过环境变量或密钥管理系统注入 `JWT_SECRET`，不能使用默认值或把 `.env` 提交到版本库；公网多实例部署还应将内存限流替换为 Redis 或网关限流。

健康检查：`GET http://localhost:1236/api/health/live` 检查进程存活，`GET http://localhost:1236/api/health/ready` 检查数据库就绪。

## 环境变量（.env）

| 变量 | 默认 | 说明 |
|---|---|---|
| `SERVER_PORT` | 1236 | 服务端口 |
| `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD` | localhost/3306/mental_health_assistant/root/无默认值 | MySQL 连接；生产环境必须显式设置密码 |
| `JWT_SECRET` | 无默认值（必填，至少32位随机字符） | JWT 签名密钥；缺失或弱密钥时拒绝启动 |
| `JWT_EXPIRATION` | 86400000 | Token 有效期（毫秒） |
| `CORS_ORIGINS` | http://localhost:5173 | 允许的前端来源，逗号分隔 |
| `UPLOAD_DIR` | uploads | 上传文件目录 |
| `AI_ENABLED` | false | false=内置模拟回复（无 Key 可演示）；true=真实大模型 |
| `AI_BASE_URL` / `AI_MODEL` / `AI_API_KEY` | deepseek 相关 | OpenAI 兼容对话协议配置 |
| `RAG_ENABLED` | true | RAG 总开关，false 退回纯模型回答 |
| `EMBEDDING_BASE_URL` / `EMBEDDING_MODEL` / `EMBEDDING_API_KEY` | SiliconFlow 相关 | 向量化（RAG 必需，与对话模型分开配） |
| `RERANK_MODEL`（可另配 `RERANK_BASE_URL/API_KEY`） | 复用 EMBEDDING_* | RAG 重排 |
| `REWRITE_MODEL` / `REWRITE_STRATEGY`（可另配 `REWRITE_*`） | Ling-mini / concat | 检索查询改写（concat=拼接最近对话，llm=模型补全指代） |
| `MEMORY_*`（BASE_URL/MODEL/API_KEY/MIN_SCORE/BELIEF_MIN_SCORE/ENABLED） | 复用 REWRITE_*，0.3 / 0.4 / true | 双轨长期记忆抽取与门槛 |
| `ADMIN_INIT` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` | true / admin / 无默认密码 | 初始管理员；未配置强密码（≥12 位）时跳过创建 |

完整键说明与占位值见 [.env.example](.env.example)。

## 建库 SQL 与迁移脚本

- **新环境**：执行 `sql/schema.sql` 初始化表结构和分类（由正式库 `mysqldump --no-data` 导出后幂等化，与迁移终态逐列核对一致）。示例文章不是生产数据，需要时再运行 `node scripts/update-20260816.mjs` 导入。
- **旧库增量升级**：`npm run migrate:all` 按**依赖顺序**执行全部 10 个迁移（全部幂等，重复执行安全）。

| 顺序 | 脚本 | 内容 | 顺序依据 |
|---|---|---|---|
| 1 | `migrate-20260816-security` | user 加密保问题/答案两列 | 无依赖 |
| 2 | `migrate-20260929-knowledge-document` | 建 knowledge_document（文档知识源） | 无依赖 |
| 3 | `migrate-20260929-rag-chunk` | 建 rag_chunk（RAG 片段+向量） | 无依赖 |
| 4 | `migrate-20261001-user-memory` | 建 user_memory（v1 单轨） | 无依赖 |
| 5 | `migrate-20261002-memory-v2` | 重建 user_memory 为双轨 v2 结构 | 必须在 4 之后（表为空才重建） |
| 6 | `migrate-20261002-memory-maintenance` | user_memory 加维护三列 + 归档索引 | 必须在 5 之后（否则重建会抹掉新列） |
| 7 | `migrate-20261003-crisis` | user 加 is_super_admin + 建 crisis_alert | 必须在 8/9 之前 |
| 8 | `migrate-20261003-alert-hash` | crisis_alert 加 message_hash 指纹 | 依赖 7 建表 |
| 9 | `migrate-20261003-risk-score` | crisis_alert 加 risk_score 风险分 | 依赖 7 建表 |
| 10 | `migrate-20261003-contact-audit` | 建 admin_contact_view_log 审计表 | 无依赖，放最后 |

也可单独执行某个迁移（`npm run migrate:security` / `migrate:rag` / `migrate:doc`）。

## 接口一览（8 个路由模块，39 个接口）

鉴权：除标注「公开」外均需 `Authorization: Bearer <token>`；管理端接口另需管理员身份。

### /api/user —— 注册登录（routes/user.ts，7 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /login | 登录（公开，按 IP 限流 20 次/10 分钟） |
| POST | /add | 注册（公开，按 IP 限流 10 次/10 分钟） |
| POST | /logout | 退出登录（公开） |
| GET | /security-question | 找回密码第一步：取密保问题（公开，IP+账号双重限流，防枚举） |
| POST | /reset-password | 找回密码第二步：校验答案并重置（公开，双重限流） |
| GET | /current | 当前登录用户信息 |
| PUT | /nickname | 改昵称（userId 取自令牌，只能改自己） |

### /api/knowledge —— 知识文章（routes/knowledge.ts，7 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /category/tree | 分类树 |
| GET | /article/page | 文章分页（关键词/分类/状态筛选） |
| GET | /article/:id | 文章详情（阅读量 +1） |
| POST | /article | 新建文章（管理员） |
| PUT | /article/:id | 编辑文章（管理员） |
| PUT | /article/:id/status | 上下架（管理员） |
| DELETE | /article/:id | 删除文章（管理员） |

### /api/knowledge-document —— 文档知识库（routes/knowledgeDocument.ts，4 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /upload | 上传 PDF/Word → 解析 → 切块 → 向量化（管理员） |
| GET | /list | 文档列表（状态/错误信息） |
| POST | /:id/reindex | 重建索引（换 embedding 模型后用） |
| DELETE | /:id | 删除文档及其全部片段（管理员） |

### /api/emotion-diary —— 情绪日记（routes/emotionDiary.ts，4 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | / | 写/更新当日日记（含 AI 情绪分析） |
| GET | /my/page | 我的日记分页 |
| GET | /admin/page | 全体用户日记分页（管理员，只给统计不给正文之外的内容） |
| DELETE | /admin/:id | 删除日记（管理员） |

### /api/psychological-chat —— AI 倾诉（routes/psychologicalChat.ts，7 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /session/start | 开启会话（历史会话沿用时带出最近上下文） |
| POST | /stream | **SSE 流式对话**：RAG 检索 + 长期记忆 + 情绪标注 + 风险打分一条链 |
| GET | /sessions | 我的会话列表 |
| PUT | /sessions/:sessionId/title | 会话重命名 |
| DELETE | /sessions/:sessionId | 删除会话 |
| GET | /sessions/:sessionId/messages | 会话消息历史 |
| GET | /session/:sessionId/emotion | 会话情绪分析结果 |

### /api/data-analytics —— 数据看板（routes/analytics.ts，1 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /overview | 管理端总览（情绪趋势/日记统计/活跃度） |

### /api/file —— 业务附件（routes/file.ts，1 个）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /upload | 图片等业务附件上传（文章封面等） |

### /api/crisis —— 高危预警（routes/crisis.ts，8 个，管理端）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /alerts | 预警列表（未处理在前；?status=handled 看历史） |
| GET | /alerts/pending-count | 待处理数量（前端轮询兜底用，比拉列表便宜） |
| GET | /alerts/stream | **SSE 实时推送**（3 秒轮询库 + 心跳，30 分钟主动断开重连） |
| GET | /alerts/:alertId/messages | 预警对应会话的完整对话（两类管理员皆可——危机介入入口） |
| GET | /alerts/:alertId/contact | 用户完整联系方式（默认给掩码，此接口逐次写审计流水） |
| PUT | /alerts/:alertId/handle | 标记已处理 |
| PUT | /alerts/:alertId/unhandle | 撤回处理（退回待处理） |
| GET | /contact-views | 联系方式查看流水（仅超管可看） |

## 测试

```bash
npm test           # node:test + tsx
```

覆盖：配置校验、RAG 切块与 HTML 清洗、长期记忆的写入队列/时间提示/维护逻辑、工具函数（安全四则运算）等。
测试不依赖 MySQL 与网络，可在任意环境直接运行。

## 演示模式

`.env` 中 `AI_ENABLED=false`（默认）时：`/stream` 不调用外部 AI，返回内置的 50ms 节奏模拟流式回复；
数据库、会话、情绪标注、预警检测照常工作。拿到 Key 后改 `AI_ENABLED=true` 即切换真实模型。
注意：RAG 与长期记忆依赖真实模型，演示模式下自动退化为普通模拟回复。

## 模块结构

```
src/
  index.ts                 入口：CORS/鉴权/静态资源挂载、路由注册、初始管理员
  config.ts / db.ts        配置（启动时校验 JWT_SECRET）/ MySQL 连接池
  prompts.ts               各场景的提示词
  middleware/
    auth.ts                JWT 鉴权（等价 JwtAuthticationFilter + AuthContext）、管理员分级
    errorHandler.ts        全局错误处理 + 异步路由包装 h()
    rateLimit.ts           内存版 IP/Key 限流
  routes/                  8 个路由模块（见上方接口一览）
  services/                userService / aiService / dataService / emotionService / crisisService
  rag/                     文档解析→切块→向量化→检索→重排→上下文组装（11 个文件）
  memory/                  双轨长期记忆：捕获/归纳/召回/维护/写入队列（9 个文件）
  tools/                   工具调用：安全四则运算/时间/天气/记忆召回（7 个文件）
  utils/                   jwt / result 统一包装 / retry
test/                      64 个测试用例
scripts/                   10 个迁移脚本 + migrate-all.mjs 顺序执行器 + 各类预览脚本
sql/schema.sql             全量建库脚本（幂等）
```

## 与 Java 版的已知差异

1. **演示模式**：Java 版在未配置 API Key 时 /stream 直接报错；本版提供模拟流式回复，便于无 Key 演示。
2. 其余行为（含 SSE 50ms 节奏、`session_` 前缀、分页 records/total、字段 camelCase）均对齐。
