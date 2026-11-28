# ai-server

Java 17 + Spring Boot 3.5 后端，默认端口 `1236`，使用 MySQL 8。

## 运行

```bash
cp .env.example .env
# 编辑数据库配置和 JWT_SECRET
mvn spring-boot:run
```

`application.yml` 读取当前工作目录的 `.env`；系统环境变量优先。空库自动初始化表和分类；已有表保留原数据并补齐所需列。也可以手动执行 `sql/schema.sql`。设置 `SCHEMA_UPGRADE=false` 可关闭启动时的结构检查。

```bash
mvn clean verify
java -jar target/ai-server.jar
```

## 环境变量

| 变量 | 用途 |
|---|---|
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` | MySQL 连接；也支持 `DB_URL` 和 `DB_USERNAME` |
| `JWT_SECRET` | 至少 32 位随机字符串，缺失或无效时拒绝启动 |
| `SERVER_PORT` / `CORS_ORIGINS` / `UPLOAD_DIR` | 端口、允许来源及上传目录 |
| `AI_ENABLED` / `AI_BASE_URL` / `AI_MODEL` / `AI_API_KEY` | 对话服务；关闭时使用模拟回复 |
| `RAG_ENABLED` / `EMBEDDING_*` / `RERANK_*` / `REWRITE_*` | 知识检索、重排、查询构造 |
| `MEMORY_ENABLED` / `MEMORY_*` | 记忆抽取与归纳 |
| `ADMIN_INIT` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 首次管理员初始化 |

完整样例见 `.env.example`。真实凭据仅保存在本地 `.env` 或部署环境中。

Windows 可运行 `start-backend.cmd`，也可以追加 `--server.port=端口`；脚本会切换到后端目录并保留配置和命令行覆盖。

## 接口

普通 JSON 响应统一为 `{code,msg,data}`，`code` 是字符串，`200` 表示成功。认证使用 `Authorization: Bearer <token>`。

| 前缀 | 功能 |
|---|---|
| `/api/health/live`、`/api/health/ready` | 存活与数据库就绪检查 |
| `/api/user` | login、add、logout、current、security-question、reset-password、nickname |
| `/api/psychological-chat` | session/start、stream、sessions、会话消息/标题/情绪 |
| `/api/emotion-diary` | 日记创建、本人分页与删除、管理员分页与删除 |
| `/api/knowledge` | category/tree、article/page、文章详情与管理 |
| `/api/knowledge-document` | upload、list、重建索引和删除 |
| `/api/memory` | 本人记忆列表与删除 |
| `/api/privacy` | policy、consent、access-logs、本人数据删除、account |
| `/api/crisis` | resources、预警列表/数量/会话/联系方式/处理/stream |
| `/api/data-analytics` | overview、trace-stats |
| `/api/file/upload` | 管理员图片上传 |

`POST /api/psychological-chat/stream` 使用 SSE：`message` 事件携带 `{code,msg,data:{content}}`，`done` 表示完成；附加事件提供处理阶段及工具状态。模型上下文从数据库恢复最近消息。

图片上限 5MB；知识文档支持 TXT、PDF、DOCX，上限 20MB。知识文档原件不作为公开静态文件提供。

## 数据与测试

全量结构位于 `sql/schema.sql`，链路追踪表位于 `sql/chat-trace.sql`。数据库初始化只包含分类，不包含个人数据或示例账号。上传内容保存在 `UPLOAD_DIR`，部署时应持久化该目录。

`mvn test` 执行 Java 测试。真实 MySQL 集成测试使用专用的 `codex_java_test_*` 数据库，需显式设置 `JAVA_TEST_DB_URL`；不会使用业务库作为测试库。
