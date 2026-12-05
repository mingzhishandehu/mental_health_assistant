-- ============================================================================
-- 解愠 · AI 心理健康助手 —— 数据库建库脚本（全量结构）
--
-- 用途：在空库上一次性建立当前版本所需的全部 15 张表（含索引与列注释）。
--       新环境部署只需要这一份脚本，可直接用于新环境初始化。
--
-- 生成方式：由本机 MySQL 8.4 的正式开发库 mysqldump --no-data 导出，
--           经后处理改写为幂等写法（CREATE TABLE IF NOT EXISTS、
--           移除 DROP TABLE 与 AUTO_INCREMENT 计数残留）。
--           后端启动时检查缺失表与所需列。
--
-- 执行方式：
--   1) 先建库：CREATE DATABASE mental_health_assistant
--      DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
--   2) 再导表：mysql -u<用户名> -p mental_health_assistant < sql/schema.sql
--
-- 幂等性：可重复执行，表已存在时跳过；不删除任何已有数据。
-- ============================================================================

/*!50503 SET NAMES utf8mb4 */;
/*!50503 SET NAMES utf8mb4 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
CREATE TABLE IF NOT EXISTS `admin_contact_view_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `admin_id` bigint NOT NULL COMMENT '查看者（管理员）',
  `alert_id` bigint DEFAULT NULL COMMENT '通过哪条预警进入的；为 NULL 表示其他入口',
  `target_user_id` bigint NOT NULL COMMENT '被查看联系方式的用户',
  `ip` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `user_agent` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `viewed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '查看时间',
  PRIMARY KEY (`id`),
  KEY `idx_view_admin_time` (`admin_id`,`viewed_at`),
  KEY `idx_view_target_time` (`target_user_id`,`viewed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='联系方式查看流水：谁在什么时候看了谁的联系方式';
CREATE TABLE IF NOT EXISTS `admin_access_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `admin_id` bigint NOT NULL,
  `target_user_id` bigint NOT NULL,
  `resource_type` varchar(32) NOT NULL,
  `resource_id` bigint DEFAULT NULL,
  `action` varchar(64) NOT NULL,
  `ip` varchar(64) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `viewed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_access_target_time` (`target_user_id`,`viewed_at`),
  KEY `idx_access_admin_time` (`admin_id`,`viewed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='管理员访问用户数据的审计记录';
CREATE TABLE IF NOT EXISTS `user_privacy_consent` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL,
  `policy_version` varchar(32) NOT NULL,
  `consented_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `withdrawn_at` datetime DEFAULT NULL,
  `ip` varchar(64) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_consent_user_time` (`user_id`,`consented_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='用户隐私政策同意记录';
CREATE TABLE IF NOT EXISTS `consultation_message` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `session_id` bigint NOT NULL,
  `sender_type` int NOT NULL,
  `message_type` int NOT NULL DEFAULT '1',
  `content` longtext COLLATE utf8mb4_unicode_ci NOT NULL,
  `emotion_tag` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ai_model` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_message_session` (`session_id`),
  KEY `idx_message_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `consultation_session` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL,
  `session_title` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `started_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_emotion_analysis` longtext COLLATE utf8mb4_unicode_ci,
  `last_emotion_updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_session_user` (`user_id`),
  KEY `idx_session_started` (`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `crisis_alert` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '出现危机的用户',
  `session_id` bigint DEFAULT NULL,
  `mood_week_end` date DEFAULT NULL,
  `message_id` bigint DEFAULT NULL COMMENT '触发预警的那条消息',
  `level` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'crisis' COMMENT 'crisis=危机，alert=预警，concern=关注',
  `reason` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '判断依据（模型给出的理由）',
  `matched_keywords` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '命中的关键词，用于回溯为什么被筛出来',
  `excerpt` varchar(1000) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '触发时的对话片段快照 —— 快照而非引用，因此查看预警不需要会话权限',
  `user_snapshot` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户信息快照（昵称/账号），列表页直接展示',
  `status` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending' COMMENT 'pending=待处理，handled=已处理',
  `handled_by` bigint DEFAULT NULL,
  `handled_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `message_hash` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '触发消息的内容指纹（sha256），用于在时间窗内去重；不建唯一约束，避免漏报',
  `risk_score` int DEFAULT NULL COMMENT '模型给出的 0-100 心理风险分；阈值 85=高危 / 60=需关注',
  `handle_note` text COLLATE utf8mb4_unicode_ci COMMENT '管理员处理备注',
  `referral` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '转介记录',
  `escalated_from` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '首次超时升级前的等级',
  `escalated_at` datetime DEFAULT NULL COMMENT '最近超时升级时间',
  `due_at` datetime DEFAULT NULL COMMENT '处理时限',
  `detection_mode` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'model' COMMENT 'model=模型判断，rule=规则兜底',
  PRIMARY KEY (`id`),
  KEY `idx_crisis_status_created` (`status`,`created_at`),
  KEY `idx_crisis_user_created` (`user_id`,`created_at`),
  KEY `idx_crisis_hash` (`session_id`,`message_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='高危预警：两类管理员都能看，是普通管理员接触对话内容的唯一入口';
CREATE TABLE IF NOT EXISTS `emotion_diary` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL,
  `diary_date` date NOT NULL,
  `mood_score` int NOT NULL,
  `dominant_emotion` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `emotion_triggers` varchar(1000) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `diary_content` varchar(2000) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `sleep_quality` int DEFAULT NULL,
  `stress_level` int DEFAULT NULL,
  `ai_emotion_analysis` longtext COLLATE utf8mb4_unicode_ci,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_diary_user` (`user_id`),
  KEY `idx_diary_date` (`diary_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `knowledge_article` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `title` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `summary` varchar(1000) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `content` longtext COLLATE utf8mb4_unicode_ci NOT NULL,
  `cover_image` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `category_id` bigint NOT NULL,
  `author_id` bigint NOT NULL,
  `author_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tags` varchar(1000) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` int NOT NULL DEFAULT '0',
  `read_count` int NOT NULL DEFAULT '0',
  `published_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_article_category` (`category_id`),
  KEY `idx_article_status` (`status`),
  KEY `idx_article_published` (`published_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `knowledge_category` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `category_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `status` int NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_category_name` (`category_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- 初始分类：使用 UTF-8 十六进制字面量，避免 Windows shell/客户端字符集转换造成乱码。
INSERT INTO `knowledge_category` (`id`, `category_name`, `sort_order`, `status`) VALUES
  (1, CONVERT(0xE68385E7BBAAE7AEA1E79086 USING utf8mb4), 1, 1),
  (2, CONVERT(0xE58E8BE58A9BE4B88EE784A6E89991 USING utf8mb4), 2, 1),
  (3, CONVERT(0xE79DA1E79CA0E581A5E5BAB7 USING utf8mb4), 3, 1),
  (4, CONVERT(0xE4BABAE99985E585B3E7B3BB USING utf8mb4), 4, 1),
  (5, CONVERT(0xE887AAE68891E68890E995BF USING utf8mb4), 5, 1)
ON DUPLICATE KEY UPDATE
  `category_name` = VALUES(`category_name`),
  `sort_order` = VALUES(`sort_order`),
  `status` = VALUES(`status`);
CREATE TABLE IF NOT EXISTS `knowledge_document` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `title` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '展示标题，默认取文件名',
  `original_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '上传时的原始文件名',
  `stored_path` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '磁盘相对路径',
  `mime_type` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `file_size` bigint NOT NULL DEFAULT '0',
  `file_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件内容 sha256，防重复上传',
  `text_length` int NOT NULL DEFAULT '0' COMMENT '解析出的字符数',
  `status` tinyint NOT NULL DEFAULT '0' COMMENT '0待索引 1已索引 2处理失败',
  `error_message` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '失败原因',
  `uploaded_by` bigint NOT NULL COMMENT '上传的管理员 id',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_document_hash` (`file_hash`),
  KEY `idx_document_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `rag_chunk` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `chunk_key` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '稳定去重键，形如 article-11-2',
  `source_type` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'article' COMMENT '知识源类型',
  `document_id` bigint NOT NULL COMMENT '来源文档 id',
  `chunk_index` int NOT NULL COMMENT '块在文档内的序号，从 0 开始',
  `document_title` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '文章标题，检索结果展示用',
  `content` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '块正文',
  `content_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '正文 sha256，用于判断是否需要重算向量',
  `embedding` json DEFAULT NULL COMMENT '向量数组',
  `embedding_model` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '算这个向量的模型名',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_chunk_key` (`chunk_key`),
  KEY `idx_chunk_document` (`source_type`,`document_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `uploaded_file` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `business_type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `business_id` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `business_field` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `original_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `stored_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `file_path` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL,
  `content_type` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `file_size` bigint NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_file_business` (`business_type`,`business_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `user` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `password` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `nickname` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `avatar` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `gender` int DEFAULT NULL,
  `birthday` date DEFAULT NULL,
  `user_type` int NOT NULL DEFAULT '1',
  `status` int NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `security_question` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '密保问题',
  `security_answer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '密保答案(bcrypt)',
  `is_super_admin` tinyint NOT NULL DEFAULT '0' COMMENT '1=最高管理员（可以查看任意会话全文）；普通管理员为 0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `user_memory` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '记忆归属的用户',
  `track` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'episodic=用户说过的事 / semantic=归纳出的稳定特征',
  `content` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '记忆正文',
  `assertion` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'fact=用户陈述的客观事实 / perception=用户的主观感受与判断',
  `category` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'fact/relationship/goal/concern/preference',
  `occurred_at` datetime DEFAULT NULL COMMENT '事件发生的时间；模糊说法(latest等)解析不出来时为 NULL',
  `occurred_hint` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户原话里的时间说法，如「上个月」',
  `score` decimal(3,2) NOT NULL DEFAULT '0.50' COMMENT '重要性 0~1',
  `mention_count` int NOT NULL DEFAULT '1' COMMENT '被反复提到的次数',
  `superseded_by` bigint DEFAULT NULL COMMENT '被哪条取代（演化链，NULL=当前有效）',
  `superseded_at` datetime DEFAULT NULL,
  `source_ids` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '语义记忆由哪些事件归纳而来',
  `source_conversation_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `last_used_at` datetime DEFAULT NULL COMMENT '最后一次被选进上下文的时间',
  `use_count` int NOT NULL DEFAULT '0' COMMENT '被选进上下文的次数',
  `archived_at` datetime DEFAULT NULL COMMENT '归档时间；NULL=活跃',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_dedupe` (`user_id`,`track`,`content`),
  KEY `idx_memory_user_track` (`user_id`,`track`,`superseded_by`),
  KEY `idx_memory_user_archived` (`user_id`,`archived_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;

CREATE TABLE IF NOT EXISTS `chat_trace` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `request_id` varchar(32) NOT NULL,
  `user_id` bigint NOT NULL,
  `session_id` bigint DEFAULT NULL,
  `message_id` bigint DEFAULT NULL,
  `current_state` varchar(16) NOT NULL,
  `first_token_ms` bigint DEFAULT NULL,
  `total_ms` bigint DEFAULT NULL,
  `risk_screen_status` varchar(32) NOT NULL DEFAULT 'skipped',
  `rag_status` varchar(32) NOT NULL DEFAULT 'disabled',
  `tool_status` varchar(64) NOT NULL DEFAULT 'none',
  `detail` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_chat_trace_request` (`request_id`),
  KEY `idx_chat_trace_created` (`created_at`),
  KEY `idx_chat_trace_user` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
