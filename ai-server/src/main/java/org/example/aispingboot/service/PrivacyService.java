package org.example.aispingboot.service;

import jakarta.servlet.http.HttpServletRequest;
import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.util.AuthContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.context.ApplicationEventPublisher;
import org.example.aispingboot.event.UserSessionsErased;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
public class PrivacyService {
    public static final String POLICY_VERSION = "2026-12-05";
    public static final List<Map<String, String>> CRISIS_RESOURCES = List.of(
            Map.of("type", "hotline", "name", "全国心理援助热线", "phone", "12356",
                    "description", "提供心理危机干预与情绪支持（以当地开通情况为准）"),
            Map.of("type", "emergency", "name", "紧急救助", "phone", "110 / 120",
                    "description", "如果你或他人正处于人身危险，请立即拨打"),
            Map.of("type", "school", "name", "学校心理中心", "phone", "",
                    "description", "请联系所在学校心理咨询中心或辅导员，获取面对面支持"));

    private final JdbcTemplate jdbc;
    private final MemoryService memories;
    private final ApplicationEventPublisher events;

    public PrivacyService(JdbcTemplate jdbc, MemoryService memories, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.memories = memories;
        this.events = events;
    }

    public Map<String, Object> privacyPolicy() {
        Map<String, Object> retention = new LinkedHashMap<>();
        retention.put("sessionsDays", 365);
        retention.put("diariesDays", 730);
        retention.put("memoriesDays", null);
        retention.put("auditLogsDays", 730);
        retention.put("crisisAlertsDays", 365);
        retention.put("description", "会话和日记分别保留 365 天和 730 天；长期记忆在用户删除前保留，可随时删除。连续低心情关怀提醒保留 365 天，高危预警随所属会话保留 365 天，管理员访问记录保留 730 天。");
        return Map.of("version", POLICY_VERSION,
                "disclaimer", "本服务仅提供一般性的情绪支持和信息，不提供医学诊断、治疗或处方。需要专业帮助时请联系持证专业人员。",
                "retention", retention, "crisisResources", CRISIS_RESOURCES);
    }

    public Map<String, Object> getConsent() {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT policy_version AS policyVersion, consented_at AS consentedAt, withdrawn_at AS withdrawnAt "
                        + "FROM user_privacy_consent WHERE user_id=? ORDER BY id DESC LIMIT 1", AuthContext.currentUserId());
        return rows.isEmpty() ? null : rows.get(0);
    }

    public Map<String, Object> saveConsent(HttpServletRequest request, boolean accepted, String policyVersion) {
        long userId = AuthContext.currentUserId();
        String version = policyVersion == null || policyVersion.isEmpty() ? POLICY_VERSION : policyVersion;
        if (!accepted) {
            jdbc.update("UPDATE user_privacy_consent SET withdrawn_at=NOW() WHERE user_id=? AND withdrawn_at IS NULL", userId);
            return Map.of("accepted", false, "policyVersion", version);
        }
        version = truncate(version, 32);
        int inserted = jdbc.update("INSERT INTO user_privacy_consent(user_id, policy_version, ip, user_agent, consented_at, withdrawn_at) "
                        + "SELECT id,?,?,?,NOW(),NULL FROM `user` WHERE id=? AND status=1", version, clientIp(request), userAgent(request), userId);
        if (inserted == 0) throw new BusinessException("401", "用户不存在或已注销");
        return Map.of("accepted", true, "policyVersion", version, "consentedAt", Instant.now().toString());
    }

    public List<Map<String, Object>> listMemories() {
        return jdbc.queryForList("SELECT id, track, content, assertion, category, occurred_at AS occurredAt, "
                        + "occurred_hint AS occurredHint, score, mention_count AS mentionCount, superseded_by AS supersededBy, "
                        + "created_at AS createdAt, archived_at AS archivedAt FROM user_memory WHERE user_id=? "
                        + "ORDER BY COALESCE(occurred_at,created_at) DESC, id DESC", AuthContext.currentUserId());
    }

    public void deleteMemory(long id) {
        if (id <= 0) throw new BusinessException("400", "记忆ID格式错误");
        long userId = AuthContext.currentUserId();
        memories.invalidatePending(userId);
        memories.withUserLock(userId, () -> jdbc.update("DELETE FROM user_memory WHERE id=? AND user_id=?", id, userId));
    }

    public void deleteSessions() {
        long userId = AuthContext.currentUserId();
        memories.invalidatePending(userId);
        memories.withUserLock(userId, () -> deleteSessions(userId));
    }

    private void deleteSessions(long userId) {
        List<Long> sessionIds = jdbc.queryForList("SELECT id FROM consultation_session WHERE user_id=? FOR UPDATE", userId)
                .stream().map(row -> ((Number) row.get("id")).longValue()).toList();
        events.publishEvent(new UserSessionsErased(userId, sessionIds));
        jdbc.update("DELETE FROM chat_trace WHERE user_id=?", userId);
        jdbc.update("DELETE m FROM consultation_message m INNER JOIN consultation_session s ON s.id=m.session_id WHERE s.user_id=?", userId);
        jdbc.update("DELETE FROM crisis_alert WHERE user_id=? AND session_id IS NOT NULL", userId);
        jdbc.update("DELETE FROM consultation_session WHERE user_id=?", userId);
    }

    @Transactional
    public void deleteDiaries() {
        long userId = AuthContext.currentUserId();
        jdbc.queryForList("SELECT id FROM `user` WHERE id=? FOR UPDATE", userId);
        jdbc.update("DELETE FROM emotion_diary WHERE user_id=?", userId);
        jdbc.update("DELETE FROM crisis_alert WHERE user_id=? AND detection_mode='weekly_mood'", userId);
    }

    public void deleteDiary(long id) {
        if (id <= 0) throw new BusinessException("400", "日记ID格式错误");
        jdbc.update("DELETE FROM emotion_diary WHERE id=? AND user_id=?", id, AuthContext.currentUserId());
    }

    public void deleteAccount() {
        long userId = AuthContext.currentUserId();
        memories.invalidatePending(userId);
        memories.withUserLock(userId, () -> {
            jdbc.queryForList("SELECT id FROM `user` WHERE id=? FOR UPDATE", userId);
            deleteSessions(userId);
            jdbc.update("DELETE FROM crisis_alert WHERE user_id=? AND session_id IS NULL", userId);
            for (String table : List.of("emotion_diary", "user_memory", "user_privacy_consent")) {
                jdbc.update("DELETE FROM " + table + " WHERE user_id=?", userId);
            }
            jdbc.update("DELETE FROM admin_contact_view_log WHERE target_user_id=? OR admin_id=?", userId, userId);
            jdbc.update("DELETE FROM admin_access_log WHERE target_user_id=? OR admin_id=?", userId, userId);
            jdbc.update("DELETE FROM `user` WHERE id=?", userId);
        });
    }

    public List<Map<String, Object>> listAccessLogs() {
        return jdbc.queryForList("SELECT id, admin_id AS adminId, resource_type AS resourceType, resource_id AS resourceId, "
                        + "action, viewed_at AS viewedAt FROM admin_access_log WHERE target_user_id=? ORDER BY viewed_at DESC, id DESC LIMIT 200",
                AuthContext.currentUserId());
    }

    public List<Map<String, Object>> listAdminAccessLogs() {
        AuthContext.requireAdmin();
        return jdbc.queryForList("SELECT id, admin_id AS adminId, target_user_id AS targetUserId, resource_type AS resourceType, "
                + "resource_id AS resourceId, action, ip, user_agent AS userAgent, viewed_at AS viewedAt "
                + "FROM admin_access_log ORDER BY viewed_at DESC, id DESC LIMIT 500");
    }

    /** 审计写入失败时拒绝完成读取，让被审计动作不能绕过记录。 */
    public void recordAdminAccess(HttpServletRequest request, long targetUserId, String resourceType, Long resourceId, String action) {
        if (!AuthContext.isAdmin()) return;
        recordAdminAccess(AuthContext.currentUserId(), targetUserId, resourceType, resourceId, action, clientIp(request), userAgent(request));
    }

    public void recordAdminAccess(long adminId, long targetUserId, String resourceType, Long resourceId, String action,
                                  String ip, String userAgent) {
        int inserted = jdbc.update("INSERT INTO admin_access_log(admin_id,target_user_id,resource_type,resource_id,action,ip,user_agent) "
                        + "SELECT a.id,u.id,?,?,?,?,? FROM `user` u INNER JOIN `user` a ON a.id=? AND a.user_type=2 AND a.status=1 WHERE u.id=?",
                truncate(resourceType, 32), resourceId, truncate(action, 64), truncate(ip, 64), truncate(userAgent, 255), adminId, targetUserId);
        if (inserted == 0) throw new BusinessException("404", "用户不存在或已注销");
    }

    @Transactional
    public void purgeExpiredData() {
        jdbc.update("DELETE t FROM chat_trace t LEFT JOIN consultation_session s ON s.id=t.session_id "
                + "WHERE t.created_at<DATE_SUB(NOW(),INTERVAL 365 DAY) OR s.started_at<DATE_SUB(NOW(),INTERVAL 365 DAY)");
        jdbc.update("DELETE m FROM consultation_message m INNER JOIN consultation_session s ON s.id=m.session_id "
                + "WHERE s.started_at<DATE_SUB(NOW(),INTERVAL 365 DAY)");
        jdbc.update("DELETE a FROM crisis_alert a LEFT JOIN consultation_session s ON s.id=a.session_id "
                + "WHERE a.created_at<DATE_SUB(NOW(),INTERVAL 365 DAY) OR s.started_at<DATE_SUB(NOW(),INTERVAL 365 DAY)");
        jdbc.update("DELETE FROM consultation_session WHERE started_at<DATE_SUB(NOW(),INTERVAL 365 DAY)");
        jdbc.update("DELETE FROM emotion_diary WHERE diary_date<DATE_SUB(CURDATE(),INTERVAL 730 DAY)");
        jdbc.update("DELETE FROM admin_access_log WHERE viewed_at<DATE_SUB(NOW(),INTERVAL 730 DAY)");
        jdbc.update("DELETE FROM admin_contact_view_log WHERE viewed_at<DATE_SUB(NOW(),INTERVAL 730 DAY)");
    }

    public static String clientIp(HttpServletRequest request) {
        return request == null ? null : truncate(request.getRemoteAddr(), 64);
    }

    public static String userAgent(HttpServletRequest request) {
        return request == null ? null : truncate(request.getHeader("User-Agent"), 255);
    }

    public static String truncate(String value, int length) {
        return value == null ? null : value.substring(0, Math.min(value.length(), length));
    }
}
