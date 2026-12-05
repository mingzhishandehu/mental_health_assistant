# 解愠 · AI 心理健康助手

面向校园场景的心理健康平台，提供 AI 倾诉、情绪日记、心理知识库、长期记忆及危机预警。

## 技术栈

| 部分 | 技术 |
|---|---|
| 后端 | Java 17、Spring Boot 3.5、Spring Security、MyBatis-Plus、JDBC、WebClient |
| 前端 | Vue 3、Vite、Element Plus、Pinia、ECharts |
| 数据库 | MySQL 8 |
| 通信 | REST、JWT Bearer、SSE |
| AI | OpenAI 兼容的对话、Embedding、Rerank 接口 |

## 本地启动

准备 JDK 17+、Maven 3.9+、MySQL 8；前端开发需要 Node.js 20.19+ 或 22.12+。

1. 创建 MySQL 数据库 `mental_health_assistant`，字符集使用 `utf8mb4`。
2. 将 `ai-server/.env.example` 复制为 `ai-server/.env`，填写数据库配置和至少 32 位的随机 `JWT_SECRET`。
3. 在 `ai-server` 目录运行 `mvn spring-boot:run`。空库会自动创建表结构及知识分类。
4. 在 `ai-vue` 目录运行 `npm ci`、`npm run dev`，打开 [http://localhost:5173](http://localhost:5173)。

后端默认监听 `1236`，前端代理 `/api` 和 `/uploads`。可以通过 [存活检查](http://localhost:1236/api/health/live) 和 [就绪检查](http://localhost:1236/api/health/ready) 检查服务。

`AI_ENABLED=false` 时使用模拟 SSE 回复，无需模型 Key；真实 AI、向量知识库和记忆抽取按 `.env.example` 配置对应服务。管理员仅在配置 `ADMIN_INIT=true`、`ADMIN_PASSWORD` 不少于 12 位且库中尚无管理员时初始化。

## 功能

- 用户注册、登录、密保找回、昵称修改。
- SSE 对话、会话重命名与删除、历史消息和情绪分析。
- 双轨长期记忆、用户记忆查看和删除。
- 情绪日记、趋势统计、管理端数据分析。连续七个自然日每天的日记评分都低于 6/10 时，管理员会在「高危预警 → 待处理」收到一条关注提醒，可记录联系结果。同一段连续低分只提醒一次。
- 知识文章管理，PDF、DOCX、TXT 文档知识库与检索。
- 危机筛查、预警分级、处理备注、转介及 SSE 通知。
- 隐私授权、本人数据删除、账号注销和管理员访问审计。

普通用户只能访问自己的对话。普通管理员通过预警查看相关会话；最高管理员可查看其他会话。后台写接口由服务端检查权限。

## 目录

```text
ai-server/
  pom.xml                 Maven 构建
  src/main/java/          控制器、服务与鉴权
  src/main/resources/     Spring 配置
  src/test/java/          Java 测试
  sql/schema.sql          全量数据库结构
ai-vue/                   Vue 前端
docker-compose.yml        Java、MySQL、Nginx 部署
```

后端构建：`cd ai-server && mvn clean verify`；启动产物：`java -jar target/ai-server.jar`。前端构建：`cd ai-vue && npm run build`。

接口与配置见 [后端说明](ai-server/README.md)，页面说明见 [前端说明](ai-vue/README.md)，部署步骤见 [部署手册](docs/部署手册.md)。
