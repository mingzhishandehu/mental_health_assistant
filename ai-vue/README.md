# ai-vue —— 解愠 · AI 心理健康助手 前端

Vue 3 + Vite 7 + Element Plus 的单页应用，对接 `ai-server`（Spring Boot, 端口 1236）。
开发模式下 `/api` 与 `/uploads` 由 Vite 代理到后端，前端代码里不出现后端地址。

## 技术栈

| 类别 | 选型 |
|---|---|
| 框架 | Vue 3（`<script setup>` 组合式 API） |
| 构建 | Vite 7 + vue-tsc（构建前做类型检查） |
| UI | Element Plus（unplugin 自动按需导入）+ 图标库 |
| 状态 | Pinia |
| 路由 | Vue Router 4（history 模式，三套布局 + 分级路由守卫） |
| 图表 | ECharts 6（管理端看板、情绪趋势） |
| 富文本 | wangEditor 5（知识文章编辑） |
| 流式对话 | @microsoft/fetch-event-source（SSE） |

## 启动

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # vue-tsc 类型检查 + 产物输出 dist/
npm run preview    # 本地预览构建产物
```

前提：后端已在 1236 端口运行（见 `../ai-server/README.md`），无需任何配置即可联通。

## 页面清单（13 个）

**前台（FrontendLayout，`/`）**

| 路径 | 文件 | 登录 | 说明 |
|---|---|---|---|
| `/` | views/home.vue | 否 | 首页 |
| `/consultation` | views/consultation.vue | 是 | AI 心理倾诉（SSE 流式对话、会话管理） |
| `/emotion-diary` | views/emotionDiary.vue | 是 | 情绪日记（打卡、趋势、AI 分析） |
| `/knowledge` | views/frontendKnowledge.vue | 否 | 知识库浏览 |
| `/knowledge/article/:id` | views/articleDetail.vue | 否 | 文章详情 |

**后台（BackendLayout，`/back`，仅管理员）**

| 路径 | 文件 | 说明 |
|---|---|---|
| `/back/crisis-alerts` | views/crisisAlerts.vue | 高危预警（SSE 实时推送 + 轮询兜底，置于菜单首位） |
| `/back/dashboard` | views/dashboard.vue | 数据分析看板 |
| `/back/knowledge` | views/knowledge.vue | 知识文章管理（富文本编辑） |
| `/back/documents` | views/knowledgeDocuments.vue | 文档知识库（上传/重建索引） |
| `/back/consultations` | views/consultations.vue | 咨询记录 |
| `/back/emotional` | views/emotional.vue | 全员情绪日志 |

**认证（AuthLayout，`/auth`）**

| 路径 | 文件 | 说明 |
|---|---|---|
| `/auth/login` | views/login.vue | 登录（管理员登录后自动进后台） |
| `/auth/register` | views/register.vue | 注册 |

## 路由守卫

`src/router/index.js` 的 `beforeEach` 实现三级分流：
未登录访问 `/back` 或需登录页面 → 跳登录；管理员（userType=2）访问前台 → 跳 `/back/dashboard`；
普通用户访问后台/认证页 → 跳回首页。`scrollBehavior` 保证切页回到顶部、浏览器前进/后退恢复原位置。

## 环境变量

参考 [.env.example](.env.example)（本目录**无需**创建 .env 也能直接开发，均有合理默认值）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `VITE_API_TARGET` | http://localhost:1236 | 开发代理目标。注意：vite.config.js 在配置阶段读取它，**写进 .env 不生效**，需用系统环境变量设置；不改即用默认值 |
| `VITE_FILE_BASE_URL` | 空（同源 /uploads） | 图片等静态资源 URL 前缀，独立文件服务时填完整 URL |

## 目录结构

```
src/
  api/            接口封装（axios + SSE）
  components/     ArticleDialog / RichTextEditor / Backend|Auth|FrontendLayout 等
  config/         fileBaseUrl 等前端常量
  router/         三套布局路由 + 分级守卫 + scrollBehavior
  stores/         Pinia 状态
  views/          13 个页面
  types/index.ts  预留的 TS 类型地基（259 行，定义了各业务实体类型），
                  尚未在业务代码中引用 —— 保留勿删，作为后续 TS 化改造的起点
```

## 说明

- 构建产物 `dist/` 为纯静态文件，生产部署交给 Nginx（见 `../docs/部署手册.md`）。
- `src/types/index.ts` 是预留的 TypeScript 类型定义地基，当前未被引用；接入方式与增量迁移策略见文件内注释。
