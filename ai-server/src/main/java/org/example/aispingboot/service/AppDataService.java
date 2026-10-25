package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.util.AuthContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.beans.factory.annotation.Autowired;

import java.sql.Date;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
public class AppDataService {
    private final JdbcTemplate jdbcTemplate;
    @Autowired
    private EmotionService emotionService;

    public AppDataService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public List<Map<String, Object>> categoryTree() {
        return jdbcTemplate.queryForList("SELECT id, category_name AS categoryName FROM knowledge_category WHERE status = 1 ORDER BY sort_order, id");
    }

    public Map<String, Object> articlePage(Map<String, String> params, boolean publishedOnly) {
        int page = positiveInt(params.get("currentPage"), positiveInt(params.get("pageNum"), 1));
        int size = Math.min(100, positiveInt(params.get("size"), positiveInt(params.get("pageSize"), 10)));
        List<Object> args = new ArrayList<>();
        StringBuilder where = new StringBuilder(" FROM knowledge_article a LEFT JOIN knowledge_category c ON c.id = a.category_id WHERE 1=1 ");
        if (publishedOnly) {
            where.append(" AND a.status = 1 ");
        }
        if (hasText(params.get("title"))) {
            where.append(" AND a.title LIKE ? ");
            args.add("%" + params.get("title") + "%");
        }
        if (hasText(params.get("categoryId"))) {
            where.append(" AND a.category_id = ? ");
            args.add(params.get("categoryId"));
        }
        if (hasText(params.get("status")) && !publishedOnly) {
            where.append(" AND a.status = ? ");
            args.add(params.get("status"));
        }
        Number total = jdbcTemplate.queryForObject("SELECT COUNT(*)" + where, Number.class, args.toArray());
        String sort = "a.updated_at";
        if ("readCount".equals(params.get("sortField"))) sort = "a.read_count";
        if ("publishedAt".equals(params.get("sortField"))) sort = "a.published_at";
        String direction = "asc".equalsIgnoreCase(params.get("sortDirection")) ? "ASC" : "DESC";
        String sql = "SELECT a.id, a.title, a.summary, a.content, a.cover_image AS coverImage, a.category_id AS categoryId, "
                + "c.category_name AS categoryName, a.author_id AS authorId, a.author_name AS authorName, a.tags, a.status, "
                + "a.read_count AS readCount, a.published_at AS publishedAt, a.created_at AS createdAt, a.updated_at AS updatedAt"
                + where + " ORDER BY " + sort + " " + direction + " LIMIT ? OFFSET ?";
        args.add(size);
        args.add((long) (page - 1) * size);
        List<Map<String, Object>> records = jdbcTemplate.queryForList(sql, args.toArray());
        for (Map<String, Object> record : records) {
            record.put("tagArray", splitTags((String) record.get("tags")));
        }
        return pageResult(records, total == null ? 0 : total.longValue());
    }

    public Map<String, Object> articleDetail(long id, boolean incrementRead) {
        return articleDetail(id, incrementRead, false);
    }

    public Map<String, Object> articleDetail(long id, boolean incrementRead, boolean publishedOnly) {
        if (incrementRead) jdbcTemplate.update("UPDATE knowledge_article SET read_count = read_count + 1 WHERE id = ? AND status = 1", id);
        String visibility = publishedOnly ? " AND a.status = 1" : "";
        List<Map<String, Object>> rows = jdbcTemplate.queryForList("SELECT a.id, a.title, a.summary, a.content, a.cover_image AS coverImage, a.category_id AS categoryId, c.category_name AS categoryName, a.author_id AS authorId, a.author_name AS authorName, a.tags, a.status, a.read_count AS readCount, a.published_at AS publishedAt, a.created_at AS createdAt, a.updated_at AS updatedAt FROM knowledge_article a LEFT JOIN knowledge_category c ON c.id = a.category_id WHERE a.id = ?" + visibility, id);
        if (rows.isEmpty()) throw new BusinessException("文章不存在");
        Map<String, Object> article = rows.get(0);
        article.put("tagArray", splitTags((String) article.get("tags")));
        return article;
    }

    public Map<String, Object> saveArticle(Map<String, Object> data, Long articleId) {
        AuthContext.requireAdmin();
        Long userId = AuthContext.currentUserId();
        String title = text(data.get("title"));
        String content = text(data.get("content"));
        Number categoryId = number(data.get("categoryId"));
        if (title.isBlank() || content.isBlank() || categoryId == null) throw new BusinessException("文章标题、分类和内容不能为空");
        String tags = text(data.get("tags"));
        String cover = text(data.get("coverImage"));
        String summary = text(data.get("summary"));
        if (articleId == null) {
            GeneratedKeyHolder keys = new GeneratedKeyHolder();
            jdbcTemplate.update(connection -> {
                var statement = connection.prepareStatement("INSERT INTO knowledge_article(title, summary, content, cover_image, category_id, author_id, author_name, tags, status) SELECT ?,?,?,?,?,id,COALESCE(NULLIF(nickname,''),username),?,0 FROM `user` WHERE id = ?", new String[]{"id"});
                statement.setString(1, title);
                statement.setString(2, summary);
                statement.setString(3, content);
                statement.setString(4, cover);
                statement.setLong(5, categoryId.longValue());
                statement.setString(6, tags);
                statement.setLong(7, userId);
                return statement;
            }, keys);
            Number createdId = keys.getKey();
            if (createdId == null) throw new BusinessException("文章保存失败");
            return articleDetail(createdId.longValue(), false);
        }
        jdbcTemplate.update("UPDATE knowledge_article SET title=?, summary=?, content=?, cover_image=?, category_id=?, tags=? WHERE id=?", title, summary, content, cover, categoryId.longValue(), tags, articleId);
        return articleDetail(articleId, false);
    }

    public void changeArticleStatus(long id, int status) {
        AuthContext.requireAdmin();
        jdbcTemplate.update("UPDATE knowledge_article SET status=?, published_at=CASE WHEN ?=1 THEN COALESCE(published_at, CURRENT_TIMESTAMP) ELSE published_at END WHERE id=?", status, status, id);
    }

    public void deleteArticle(long id) {
        AuthContext.requireAdmin();
        jdbcTemplate.update("DELETE FROM knowledge_article WHERE id = ?", id);
    }

    public Map<String, Object> addDiary(Map<String, Object> data) {
        Long userId = AuthContext.currentUserId();
        if (jdbcTemplate.queryForList("SELECT id FROM `user` WHERE id=?", userId).isEmpty()) {
            throw new BusinessException("账户不存在");
        }
        String date = text(data.get("diaryDate"));
        Integer score = diaryScore(data.get("moodScore"), "情绪评分", 1, 10, false);
        if (date.isBlank() || score == null) throw new BusinessException("日期和情绪评分不能为空");
        Date diaryDate;
        try {
            diaryDate = Date.valueOf(LocalDate.parse(date));
        } catch (RuntimeException exception) {
            throw new BusinessException("400", "日期格式错误");
        }
        Integer sleepQuality = diaryScore(data.get("sleepQuality"), "睡眠质量", 0, 5, true);
        Integer stressLevel = diaryScore(data.get("stressLevel"), "压力水平", 0, 5, true);
        if (text(data.get("dominantEmotion")).length() > 50 || text(data.get("emotionTriggers")).length() > 1000
                || text(data.get("diaryContent")).length() > 2000) throw new BusinessException("400", "日记内容超过长度限制");
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbcTemplate.update(connection -> {
            var statement = connection.prepareStatement("INSERT INTO emotion_diary(user_id, diary_date, mood_score, dominant_emotion, emotion_triggers, diary_content, sleep_quality, stress_level) VALUES(?,?,?,?,?,?,?,?)",
                    java.sql.Statement.RETURN_GENERATED_KEYS);
            statement.setLong(1, userId);
            statement.setDate(2, diaryDate);
            statement.setInt(3, score);
            statement.setString(4, text(data.get("dominantEmotion")));
            statement.setString(5, text(data.get("emotionTriggers")));
            statement.setString(6, text(data.get("diaryContent")));
            statement.setObject(7, sleepQuality);
            statement.setObject(8, stressLevel);
            return statement;
        }, keys);
        Number diaryId = keys.getKey();
        if (diaryId == null) throw new BusinessException("日记保存失败");
        String dominant = text(data.get("dominantEmotion"));
        String triggers = text(data.get("emotionTriggers"));
        String content = text(data.get("diaryContent"));
        String input = "今日主要情绪：" + (dominant.isEmpty() ? "未标记" : dominant) + "，情绪评分：" + score + "/10"
                + (triggers.isBlank() ? "" : "\n情绪触发因素：" + triggers)
                + (content.isBlank() ? "" : "\n今日感想：" + content);
        // 情绪分析最长含 30s 外部模型调用，放在插入之后单独执行：
        // 不能在事务里跑，否则期间一直占着连接池连接（仅 10 个），并发写日记会拖垮全部数据库操作
        Map<String, Object> analysis;
        try {
            analysis = emotionService.analyze(List.of(input));
        } catch (RuntimeException exception) {
            return Map.of("success", true);
        }
        jdbcTemplate.update("UPDATE emotion_diary SET ai_emotion_analysis=? WHERE id=? AND user_id=?", serialize(analysis), diaryId.longValue(), userId);
        return Map.of("success", true);
    }

    public Map<String, Object> myDiaryPage(Map<String, String> params) {
        Long userId = AuthContext.currentUserId();
        int page = positiveInt(params.get("currentPage"), 1);
        int size = Math.min(100, positiveInt(params.get("size"), 10));
        List<Object> args = new ArrayList<>();
        StringBuilder where = new StringBuilder(" FROM emotion_diary d WHERE d.user_id = ? ");
        args.add(userId);
        if (hasText(params.get("startDate"))) {
            where.append(" AND d.diary_date >= ? ");
            args.add(Date.valueOf(LocalDate.parse(params.get("startDate"))));
        }
        if (hasText(params.get("endDate"))) {
            where.append(" AND d.diary_date <= ? ");
            args.add(Date.valueOf(LocalDate.parse(params.get("endDate"))));
        }
        Number total = jdbcTemplate.queryForObject("SELECT COUNT(*)" + where, Number.class, args.toArray());
        String sql = "SELECT d.id, d.diary_date AS diaryDate, d.mood_score AS moodScore, d.dominant_emotion AS dominantEmotion, d.emotion_triggers AS emotionTriggers, d.diary_content AS diaryContent, d.sleep_quality AS sleepQuality, d.stress_level AS stressLevel, d.ai_emotion_analysis AS aiEmotionAnalysis, d.created_at AS createdAt, d.updated_at AS updatedAt" + where + " ORDER BY d.diary_date DESC, d.created_at DESC, d.id DESC LIMIT ? OFFSET ?";
        args.add(size);
        args.add((long) (page - 1) * size);
        return pageResult(jdbcTemplate.queryForList(sql, args.toArray()), total == null ? 0 : total.longValue());
    }

    public Map<String, Object> diaryPage(Map<String, String> params) {
        AuthContext.requireAdmin();
        int page = positiveInt(params.get("current"), positiveInt(params.get("currentPage"), 1));
        int size = Math.min(100, positiveInt(params.get("size"), 10));
        List<Object> args = new ArrayList<>();
        StringBuilder where = new StringBuilder(" FROM emotion_diary d LEFT JOIN `user` u ON u.id=d.user_id WHERE 1=1 ");
        if (hasText(params.get("userId"))) { where.append(" AND d.user_id=? "); args.add(params.get("userId")); }
        String range = params.get("moodScreRange");
        if (range != null && range.matches("[1-9]-(10|[1-9])")) { String[] parts = range.split("-"); where.append(" AND d.mood_score BETWEEN ? AND ? "); args.add(Integer.parseInt(parts[0])); args.add(Integer.parseInt(parts[1])); }
        Number total = jdbcTemplate.queryForObject("SELECT COUNT(*)" + where, Number.class, args.toArray());
        String sql = "SELECT d.id, d.user_id AS userId, u.username, u.nickname, d.diary_date AS diaryDate, d.mood_score AS moodScore, d.dominant_emotion AS dominantEmotion, d.emotion_triggers AS emotionTriggers, d.diary_content AS diaryContent, d.sleep_quality AS sleepQuality, d.stress_level AS stressLevel, d.ai_emotion_analysis AS aiEmotionAnalysis, d.created_at AS createdAt, d.updated_at AS updatedAt" + where + " ORDER BY d.diary_date DESC, d.id DESC LIMIT ? OFFSET ?";
        args.add(size); args.add((long) (page - 1) * size);
        return pageResult(jdbcTemplate.queryForList(sql, args.toArray()), total == null ? 0 : total.longValue());
    }

    public void deleteDiary(long id) { AuthContext.requireAdmin(); jdbcTemplate.update("DELETE FROM emotion_diary WHERE id=?", id); }

    public void deleteOwnDiary(long id) {
        if (id <= 0) throw new BusinessException("400", "日记ID格式错误");
        jdbcTemplate.update("DELETE FROM emotion_diary WHERE id=? AND user_id=?", id, AuthContext.currentUserId());
    }

    public Map<String, Object> sessionPage(Map<String, String> params) {
        Long userId = AuthContext.currentUserId();
        // 普通管理员不能通过会话列表浏览全量倾诉内容；只有最高管理员可审计他人会话。
        boolean canSeeAll = isSuperAdmin(userId);
        int page = positiveInt(params.get("pageNum"), positiveInt(params.get("currentPage"), 1));
        int size = Math.min(100, positiveInt(params.get("pageSize"), positiveInt(params.get("size"), 10)));
        List<Object> args = new ArrayList<>();
        String where = canSeeAll ? " WHERE 1=1 " : " WHERE s.user_id=? ";
        if (!canSeeAll) args.add(userId);
        Number total = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM consultation_session s" + where, Number.class, args.toArray());
        // lastMessageContent 用相关子查询取最新一条，不用 GROUP_CONCAT：
        // 它有 group_concat_max_len（默认 1024 字节）会在字节边界截断长消息，
        // 且内容里出现 "||" 会破坏 SUBSTRING_INDEX 的切分
        String sql = "SELECT s.id, s.user_id AS userId, u.nickname AS userNickname, s.session_title AS sessionTitle, s.started_at AS startedAt, COUNT(m.id) AS messageCount, MAX(m.created_at) AS lastMessageTime, TIMESTAMPDIFF(MINUTE, MIN(m.created_at), MAX(m.created_at)) AS spanMinutes, (SELECT m2.content FROM consultation_message m2 WHERE m2.session_id=s.id ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS lastMessageContent FROM consultation_session s LEFT JOIN `user` u ON u.id=s.user_id LEFT JOIN consultation_message m ON m.session_id=s.id" + where + " GROUP BY s.id ORDER BY COALESCE(MAX(m.created_at), s.started_at) DESC LIMIT ? OFFSET ?";
        args.add(size); args.add((long) (page - 1) * size);
        return pageResult(jdbcTemplate.queryForList(sql, args.toArray()), total == null ? 0 : total.longValue());
    }

    public List<Map<String, Object>> sessionMessages(long sessionId) {
        ensureSessionAccess(sessionId);
        return jdbcTemplate.queryForList("SELECT id, session_id AS sessionId, sender_type AS senderType, message_type AS messageType, content, emotion_tag AS emotionTag, ai_model AS aiModel, created_at AS createdAt FROM consultation_message WHERE session_id=? ORDER BY created_at, id", sessionId);
    }

    @Transactional
    public void deleteSession(long sessionId) {
        ensureSessionAccess(sessionId);
        jdbcTemplate.queryForList("SELECT id FROM consultation_session WHERE id=? FOR UPDATE", sessionId);
        jdbcTemplate.update("DELETE FROM chat_trace WHERE session_id=?", sessionId);
        jdbcTemplate.update("DELETE FROM crisis_alert WHERE session_id=?", sessionId);
        jdbcTemplate.update("DELETE FROM consultation_message WHERE session_id=?", sessionId);
        jdbcTemplate.update("DELETE FROM consultation_session WHERE id=?", sessionId);
    }

    public Map<String, Object> sessionEmotion(long sessionId) {
        ensureSessionAccess(sessionId);
        List<Map<String, Object>> rows = jdbcTemplate.queryForList("SELECT last_emotion_analysis FROM consultation_session WHERE id=?", sessionId);
        if (!rows.isEmpty() && rows.get(0).get("last_emotion_analysis") != null) {
            try { return new com.fasterxml.jackson.databind.ObjectMapper().readValue((String) rows.get(0).get("last_emotion_analysis"), Map.class); } catch (Exception ignored) { }
        }
        Map<String, Object> fallback = new HashMap<>();
        fallback.put("primaryEmotion", "中性"); fallback.put("emotionScore", 50); fallback.put("isNegative", false); fallback.put("riskLevel", 0); fallback.put("suggestion", "情绪状态平稳"); fallback.put("improvementSuggestions", List.of());
        return fallback;
    }

    /** 重命名会话；普通管理员和普通用户只能修改自己的会话。 */
    public void renameSession(long sessionId, String title) {
        ensureSessionAccess(sessionId);
        String clean = text(title).trim();
        if (clean.isBlank()) throw new BusinessException("400", "会话名称不能为空");
        if (clean.length() > 50) throw new BusinessException("400", "会话名称最多 50 个字");
        jdbcTemplate.update("UPDATE consultation_session SET session_title=? WHERE id=?", clean, sessionId);
    }

    public Map<String, Object> analytics() {
        AuthContext.requireAdmin();
        Map<String, Object> overview = new HashMap<>();
        overview.put("totalUsers", scalar("SELECT COUNT(*) FROM `user`"));
        overview.put("activeUsers", scalar("SELECT COUNT(DISTINCT user_id) FROM consultation_session WHERE started_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)"));
        overview.put("totalDiaries", scalar("SELECT COUNT(*) FROM emotion_diary"));
        overview.put("todayNewDiaries", scalar("SELECT COUNT(*) FROM emotion_diary WHERE diary_date=CURDATE()"));
        overview.put("totalSessions", scalar("SELECT COUNT(*) FROM consultation_session"));
        overview.put("todayNewSessions", scalar("SELECT COUNT(*) FROM consultation_session WHERE DATE(started_at)=CURDATE()"));
        Object avg = jdbcTemplate.queryForObject("SELECT COALESCE(ROUND(AVG(mood_score),1),0) FROM emotion_diary", Object.class);
        overview.put("avgMoodScore", avg);
        Map<String, Object> result = new HashMap<>(); result.put("systemOverview", overview); result.put("emotionTrend", jdbcTemplate.queryForList("SELECT diary_date AS date, ROUND(AVG(mood_score),1) AS avgMoodScore, COUNT(*) AS recordCount FROM emotion_diary GROUP BY diary_date ORDER BY diary_date DESC LIMIT 30")); result.put("consultationStats", Map.of("totalSessions", overview.get("totalSessions"), "avgDurationMinutes", 0, "dailyTrend", jdbcTemplate.queryForList("SELECT DATE(started_at) AS date, COUNT(*) AS sessionCount, COUNT(DISTINCT user_id) AS userCount FROM consultation_session GROUP BY DATE(started_at) ORDER BY date DESC LIMIT 30"))); result.put("userActivity", jdbcTemplate.queryForList("SELECT d.date, COUNT(DISTINCT u.id) AS activeUsers, COUNT(DISTINCT CASE WHEN DATE(u.created_at)=d.date THEN u.id END) AS newUsers, COUNT(DISTINCT ed.user_id) AS diaryUsers, COUNT(DISTINCT cs.user_id) AS consultationUsers FROM (SELECT DISTINCT DATE(created_at) date FROM `user` UNION SELECT DISTINCT diary_date FROM emotion_diary UNION SELECT DISTINCT DATE(started_at) FROM consultation_session) d LEFT JOIN `user` u ON DATE(u.created_at)=d.date LEFT JOIN emotion_diary ed ON ed.diary_date=d.date LEFT JOIN consultation_session cs ON DATE(cs.started_at)=d.date GROUP BY d.date ORDER BY d.date DESC LIMIT 30")); return result;
    }

    public Map<String, Object> saveFile(String businessType, String businessId, String businessField, String originalName, String storedName, String path, String contentType, long size) { jdbcTemplate.update("INSERT INTO uploaded_file(business_type,business_id,business_field,original_name,stored_name,file_path,content_type,file_size) VALUES(?,?,?,?,?,?,?,?)", businessType, businessId, businessField, originalName, storedName, path, contentType, size); return Map.of("filePath", path, "originalName", originalName, "fileSize", size); }

    public boolean canAccessSession(long id, Long userId) {
        if (isSuperAdmin(userId)) return true;
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM consultation_session WHERE id=? AND user_id=?", Integer.class, id, userId);
        return count != null && count > 0;
    }

    private void ensureSessionAccess(long id) {
        if (!canAccessSession(id, AuthContext.currentUserId())) throw new BusinessException("无权访问该会话");
    }

    /** 最高管理员标记实时查库，不从 JWT 读取，权限撤销立即生效。 */
    private boolean isSuperAdmin(long userId) {
        try {
            Integer flag = jdbcTemplate.queryForObject(
                    "SELECT is_super_admin FROM `user` WHERE id=? AND user_type=2", Integer.class, userId);
            return Integer.valueOf(1).equals(flag);
        } catch (RuntimeException ignored) {
            // 兼容尚未执行安全迁移的旧库：缺少字段时按普通用户权限处理。
            return false;
        }
    }
    private Object scalar(String sql) { return jdbcTemplate.queryForObject(sql, Object.class); }
    private String serialize(Object data) { try { return new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(data); } catch (Exception error) { return "{}"; } }
    private Map<String, Object> pageResult(List<Map<String, Object>> records, long total) { Map<String, Object> result = new HashMap<>(); result.put("records", records); result.put("total", total); return result; }
    private static List<String> splitTags(String tags) { return tags == null || tags.isBlank() ? List.of() : List.of(tags.split(",")); }
    private static int positiveInt(String value, int fallback) { try { int number = Integer.parseInt(value); return number > 0 ? number : fallback; } catch (Exception e) { return fallback; } }
    private static boolean hasText(String value) { return value != null && !value.isBlank(); }
    private static String text(Object value) { return value == null ? "" : String.valueOf(value); }
    private static Integer diaryScore(Object value, String label, int minimum, int maximum, boolean optional) {
        if (value == null || text(value).isBlank()) {
            if (optional) return null;
            throw new BusinessException("400", label + "不能为空");
        }
        try {
            int score = new java.math.BigDecimal(text(value)).intValueExact();
            if (score >= minimum && score <= maximum) return score;
        } catch (NumberFormatException | ArithmeticException ignored) { }
        throw new BusinessException("400", label + "须为" + minimum + "到" + maximum + "之间的整数");
    }
    private static Number number(Object value) { return value instanceof Number ? (Number) value : (value == null || text(value).isBlank() ? null : Long.valueOf(text(value))); }
    private static Integer numberValue(Object value) { Number number = number(value); return number == null ? null : number.intValue(); }
}
