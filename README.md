# 解愠 · AI 心理健康助手

> 「解愠」取自《史记》"琴音以解愠"—— 用对话与陪伴，化解情绪的郁结。
>
> 一个面向校园场景的 AI 心理健康平台：普通用户可以与 AI 倾诉、记录情绪日记、浏览心理健康知识库；
> 管理员通过数据分析与**高危预警**感知整体状态——平时看不到任何倾诉内容，只有出现危机信号时才能沿最小暴露原则介入。

## 架构总览

```mermaid
flowchart LR
    subgraph client["浏览器"]
        FE["Vue 3 前端 (ai-vue)"]
    end
    subgraph vite["Vite Dev Server (:5173)"]
        P1["代理 /api  →  http://localhost:1236"]
        P2["代理 /uploads →  http://localhost:1236"]
    end
    subgraph server["Express 后端 (ai-server, :1236)"]
        AUTH["JWT 鉴权 + IP 限流"]
        API["8 个路由模块 / 39 个接口"]
        RAG["RAG：解析→切块→向量化→检索→重排"]
        MEM["双轨长期记忆"]
        CRISIS["高危预警检测（SSE 推送）"]
    end
    DB[("MySQL 8\nmental_health_assistant")]
    AI["AI 服务（OpenAI 兼容协议）\n对话 / 向量 / 重排 / 改写"]

    FE --> P1
    FE --> P2
    P1 --> AUTH --> API
    P2 --> API
    API --> DB
    API --> AI
    RAG --> DB
    RAG --> AI
    MEM --> DB
    CRISIS --> DB
```

生产部署时，前端构建产物由 Nginx 托管并由 Nginx 完成同样的反代（见 `docs/部署手册.md`）。

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | Vue 3 + Vite 7 + Element Plus + Pinia + Vue Router 4 | 13 个页面，前台/后台/认证三套布局 |
| 可视化 | ECharts 6 | 管理端数据分析看板、情绪趋势 |
| 富文本 | wangEditor 5 | 知识文章编辑 |
| 流式对话 | @microsoft/fetch-event-source + SSE | 打字机式 AI 回复 |
| 后端 | Express 4 + TypeScript (strict) | 8 个路由模块、39 个接口 |
| 数据库 | MySQL 8（mysql2 连接池） | 12 张表，见 `ai-server/sql/schema.sql` |
| AI 接入 | OpenAI 兼容协议（DeepSeek / SiliconFlow 实测可用） | 对话、Embedding、Rerank、查询改写均为可独立替换的配置 |
| 鉴权 | JWT（Bearer） | 密钥启动时强校验（≥32 位随机字符） |

## 目录结构

```
ai心理健康助手/
├── ai-server/               # Express + TS 后端（端口 1236）
│   ├── src/                 # 源码：routes/services/middleware/rag/memory/tools
│   ├── sql/schema.sql       # 全量建库脚本（幂等，新环境只此一份）
│   ├── scripts/             # 10 个迁移脚本 + migrate-all 顺序执行器
│   ├── test/                # 64 个测试用例（node:test + tsx）
│   └── .env.example         # 环境变量样例（真实密钥只放 .env）
├── ai-vue/                  # Vue 3 前端
│   ├── src/views/           # 13 个页面
│   └── .env.example         # 前端环境变量样例
├── design-assets/           # 设计素材（鼠标指针等，未被代码引用，仅存档）
└── docs/                    # 部署手册与架构说明
```

## 10 分钟从零启动清单

前提：已安装 **Node.js ≥ 20**（本机验证版本 v24.12.0）与 **MySQL 8**（本机验证版本 8.4，服务正在运行）。

```bash
# ① 建库（一次性）
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS mental_health_assistant DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

# ② 导入全量表结构（幂等，12 张表；不需要再跑任何迁移脚本）
mysql -u root -p mental_health_assistant < ai-server/sql/schema.sql

# ③ 启动后端
cd ai-server
npm install
copy .env.example .env      # macOS/Linux 用 cp
#   编辑 .env：至少填 DB_PASSWORD 与 JWT_SECRET（≥32 位随机字符）
#   AI_ENABLED 保持 false 即为演示模式，无需任何 AI Key
npm run dev                 # tsx watch 热重载，监听 http://localhost:1236
#   验证：浏览器打开 http://localhost:1236/api/health/ready 应返回 JSON

# ④ 启动前端
cd ../ai-vue
npm install
npm run dev                 # http://localhost:5173（/api 与 /uploads 已自动代理到 1236）
```

打开 http://localhost:5173 ：注册一个普通账号即可体验 AI 倾诉和情绪日记；知识库分类会自动初始化，文章内容可由管理员上传或导入演示数据；
管理员后台入口在 `/auth/login` 登录后自动跳转（管理员由 .env 里的 ADMIN_* 在首次启动时创建，
需 ADMIN_PASSWORD ≥ 12 位且非默认值）。

> 若 `mysql` 命令不在 PATH 中，请使用 MySQL 安装目录下的完整路径，
> 如 `"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe"`。
> 已有旧库需要增量升级？用 `cd ai-server && npm run migrate:all`（10 个迁移按依赖顺序执行，全部幂等）。
> 新环境用 schema.sql 一步到位即可，无需跑迁移。

## 功能清单

**用户端**
- AI 心理倾诉：SSE 流式对话，带情绪标注与会话管理（重命名/删除/历史回看）
- 双轨长期记忆：系统自动从对话中提炼「事件」与「稳定特征」，跨会话记住你（可在对话中问"你还记得我吗"验证）
- RAG 知识库问答：知识文章 + 上传文档（PDF/Word）统一检索，回答可溯源
- 情绪日记：每日心情打分、触发因素、AI 情绪分析
- 知识库浏览：分类/标签/搜索、阅读量统计

**管理端**
- 数据分析看板：情绪趋势、日记统计、活跃度
- 高危预警：每条消息实时打 0-100 风险分，超阈值报警；SSE 实时推送 + 轮询兜底
- 预警分级介入：普通管理员只能看预警快照与完整对话（限触发段），最高管理员才能看全部倾诉史
- 联系方式保护：默认掩码展示，查看完整号码逐次留审计流水
- 知识管理：文章与文档知识库的增删改查、重建索引

## 演示模式与 RAG 配置

`.env` 中 `AI_ENABLED=false`（默认）时，后端**不调用任何外部 AI**：

- 对话返回内置的、带 50ms 节奏的模拟流式回复，SSE 全链路真实可用；
- 界面、数据库、会话记录、情绪日记、预警检测全部正常工作；
- 唯一降级：RAG 检索与长期记忆依赖真实模型，演示模式下自动退回普通模拟回复。

拿到 Key 后把 `AI_ENABLED=true` 并填入 `AI_API_KEY` 即切换到真实模型，无需改任何代码。

要启用真正的知识库向量检索，还需要单独配置 `EMBEDDING_API_KEY`、`EMBEDDING_BASE_URL` 和 `EMBEDDING_MODEL`。
未配置 Embedding Key 时，系统会保留文章浏览和问答链路，但检索会明确降级为不引用向量知识库的模式；这不是 RAG 已经验证通过的状态。

### 导入演示文章

`schema.sql` 只负责初始化表结构和知识库分类，不把示例文章和用户数据写入新环境。需要本地演示文章时，先完成数据库和环境变量配置，再执行：

```bash
cd ai-server
node scripts/update-20260816.mjs
```

脚本会补齐文章和封面，并且不会删除用户数据。管理员密码只有在显式设置 `RESET_ADMIN_PASSWORD=true` 时才会更新。

## 更多文档

- 后端接口一览与迁移说明：[ai-server/README.md](ai-server/README.md)
- 前端页面与启动说明：[ai-vue/README.md](ai-vue/README.md)
- 部署（Docker Compose / 云服务器 + pm2 + nginx）：[docs/部署手册.md](docs/部署手册.md)
