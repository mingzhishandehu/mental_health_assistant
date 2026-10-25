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
