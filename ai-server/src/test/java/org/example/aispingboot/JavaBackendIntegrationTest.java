package org.example.aispingboot;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.example.aispingboot.config.SchemaInitializer;
import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.service.CrisisService;
import org.example.aispingboot.service.PrivacyService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.transaction.support.TransactionTemplate;
import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.sql.Statement;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "app.admin.init=false", "app.ai-enabled=false", "AI_ENABLED=false", "MEMORY_ENABLED=false",
        "RAG_ENABLED=false", "REDIS_URL=", "spring.config.import=optional:file:.env[.properties]",
        "jwt.secret=codex-integration-only-random-secret-at-least-32-chars", "app.schema-upgrade=true"
})
@EnabledIfEnvironmentVariable(named = "JAVA_TEST_DB_URL", matches = "jdbc:mysql:.*")
class JavaBackendIntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired JdbcTemplate jdbc;
    @Autowired SchemaInitializer schema;
    @Autowired ObjectMapper mapper;
    @Autowired PrivacyService privacy;
    @Autowired CrisisService crisis;
    @Autowired TransactionTemplate transaction;
    @Autowired DataSource dataSource;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) throws Exception {
        String url = System.getenv("JAVA_TEST_DB_URL");
        if (url == null || !url.matches("jdbc:mysql://[^/]+/codex_java_test_[a-zA-Z0-9_]+(?:\\?.*)?")) {
            throw new IllegalArgumentException("Integration tests require an isolated codex_java_test_* database");
        }
        properties.add("spring.datasource.url", () -> url);
        String uploads = Files.createTempDirectory("jieyu-java-test-uploads-").toString();
        properties.add("app.upload-dir", () -> uploads);
    }

    @Test void userCredentialsAndLivePermissionsRemainCompatible() {
        Account alice = register();
        Account bob = register();
        assertThat(call(HttpMethod.GET, "/api/user/current", null, null).getStatusCode().value()).isEqualTo(401);
        assertThat(call(HttpMethod.GET, "/api/knowledge/category/tree", null, "expired-token").getBody().path("code").asText()).isEqualTo("200");
        ok(call(HttpMethod.PUT, "/api/user/nickname", Map.of("nickname", "新昵称", "userId", bob.id), alice.token));
        assertThat(ok(call(HttpMethod.GET, "/api/user/current", null, alice.token)).path("nickname").asText()).isEqualTo("新昵称");
        assertThat(ok(call(HttpMethod.GET, "/api/user/current", null, bob.token)).path("nickname").asText()).isNotEqualTo("新昵称");
        JsonNode question = ok(call(HttpMethod.GET, "/api/user/security-question?username=" + alice.name.toUpperCase(), null, null));
        assertThat(question.path("securityQuestion").asText()).isEqualTo("测试问题");
        ok(call(HttpMethod.POST, "/api/user/reset-password", Map.of("username", alice.name, "securityAnswer", "answer", "newPassword", "new-password-123", "confirmPassword", "new-password-123"), null));
        ok(call(HttpMethod.POST, "/api/user/login", Map.of("username", alice.name, "password", "new-password-123"), null));
        assertThat(jdbc.queryForObject("SELECT password FROM `user` WHERE id=?", String.class, alice.id)).startsWith("$2");
        jdbc.update("UPDATE `user` SET status=0 WHERE id=?", bob.id);
        assertThat(call(HttpMethod.GET, "/api/user/current", null, bob.token).getStatusCode().value()).isEqualTo(403);
    }

    @Test void chatStreamsAndHistoryRespectSessionOwnership() {
        Account alice = register(), bob = register();
        String session = ok(call(HttpMethod.POST, "/api/psychological-chat/session/start", Map.of("initialMessage", "最近有点累", "sessionTitle", "测试会话"), alice.token)).path("sessionId").asText();
        long id = Long.parseLong(session.replace("session_", ""));
        HttpHeaders headers = headers(alice.token);
        headers.setAccept(java.util.List.of(MediaType.TEXT_EVENT_STREAM));
        ResponseEntity<String> stream = http.exchange("/api/psychological-chat/stream", HttpMethod.POST,
                new HttpEntity<>(Map.of("sessionId", session, "userMessage", "今天我感到有些疲惫"), headers), String.class);
        assertThat(stream.getStatusCode().value()).isEqualTo(200);
        assertThat(stream.getBody()).contains("event:message", "event:done", "\"code\":\"200\"");
        assertThat(ok(call(HttpMethod.GET, "/api/psychological-chat/sessions/" + id + "/messages", null, alice.token)).size()).isGreaterThanOrEqualTo(2);
        assertThat(call(HttpMethod.GET, "/api/psychological-chat/sessions/" + id + "/messages", null, bob.token).getBody().path("code").asText()).isNotEqualTo("200");
        ok(call(HttpMethod.PUT, "/api/psychological-chat/sessions/" + id + "/title", Map.of("sessionTitle", "新的会话名"), alice.token));
        assertThat(ok(call(HttpMethod.GET, "/api/psychological-chat/sessions?pageSize=10", null, alice.token)).path("records").get(0).path("sessionTitle").asText()).isEqualTo("新的会话名");
        assertThat(ok(call(HttpMethod.GET, "/api/psychological-chat/session/" + session + "/emotion", null, alice.token)).has("primaryEmotion")).isTrue();
        ok(call(HttpMethod.DELETE, "/api/psychological-chat/sessions/" + id, null, alice.token));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM consultation_message WHERE session_id=?", Long.class, id)).isZero();
    }

    @Test void diariesConsentMemoriesAndAccountDeletionAreScopedToCurrentUser() {
        Account alice = register(), bob = register();
        ok(call(HttpMethod.POST, "/api/privacy/consent", Map.of("accepted", true, "policyVersion", "2026-10-07"), alice.token));
        assertThat(ok(call(HttpMethod.GET, "/api/privacy/consent", null, alice.token)).path("policyVersion").asText()).isEqualTo("2026-10-07");
        ok(call(HttpMethod.POST, "/api/emotion-diary", Map.of("diaryDate", "2026-10-15", "moodScore", 6, "dominantEmotion", "平静", "diaryContent", "今天散步了"), alice.token));
        ok(call(HttpMethod.POST, "/api/emotion-diary", Map.of("diaryDate", "2026-10-15", "moodScore", 7, "dominantEmotion", "开心", "diaryContent", "傍晚又见到了朋友"), alice.token));
        JsonNode diaries = ok(call(HttpMethod.GET, "/api/emotion-diary/my/page", null, alice.token));
        assertThat(diaries.path("total").asLong()).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM emotion_diary WHERE user_id=? AND diary_content='今天散步了'", Long.class, alice.id)).isOne();
        long diary = diaries.path("records").get(0).path("id").asLong();
        assertThat(diaries.path("records").get(0).path("aiEmotionAnalysis").asText()).contains("primaryEmotion");
        ok(call(HttpMethod.DELETE, "/api/emotion-diary/" + diary, null, bob.token));
        assertThat(ok(call(HttpMethod.GET, "/api/emotion-diary/my/page", null, alice.token)).path("total").asLong()).isEqualTo(2);
        jdbc.update("INSERT INTO user_memory(user_id,track,content,assertion,category) VALUES(?,'episodic','喜欢散步','fact','preference')", alice.id);
        JsonNode memories = ok(call(HttpMethod.GET, "/api/memory", null, alice.token));
        assertThat(memories.size()).isOne();
        ok(call(HttpMethod.DELETE, "/api/memory/" + memories.get(0).path("id").asLong(), null, alice.token));
        assertThat(ok(call(HttpMethod.GET, "/api/memory", null, alice.token)).size()).isZero();
        ok(call(HttpMethod.DELETE, "/api/privacy/account", null, alice.token));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM emotion_diary WHERE user_id=?", Long.class, alice.id)).isZero();
        assertThat(call(HttpMethod.GET, "/api/user/current", null, alice.token).getStatusCode().value()).isEqualTo(401);
        assertThat(ok(call(HttpMethod.GET, "/api/user/current", null, bob.token)).path("id").asLong()).isEqualTo(bob.id);
    }

    @Test void articlePublishingAndDocumentUploadsRequireAdministrators() {
        Account admin = admin(), viewer = register();
        Map<String, Object> article = Map.of("title", "测试文章", "content", "<p>规律作息有助于情绪稳定。</p>", "categoryId", 1);
        assertThat(call(HttpMethod.POST, "/api/knowledge/article", article, viewer.token).getBody().path("code").asText()).isNotEqualTo("200");
        long id = ok(call(HttpMethod.POST, "/api/knowledge/article", article, admin.token)).path("id").asLong();
        assertThat(call(HttpMethod.GET, "/api/knowledge/article/" + id, null, null).getBody().path("code").asText()).isNotEqualTo("200");
        ok(call(HttpMethod.PUT, "/api/knowledge/article/" + id + "/status", Map.of("status", 1), admin.token));
        ok(call(HttpMethod.GET, "/api/knowledge/article/" + id + "?preview=1", null, admin.token));
        assertThat(jdbc.queryForObject("SELECT read_count FROM knowledge_article WHERE id=?", Long.class, id)).isZero();
        ok(call(HttpMethod.GET, "/api/knowledge/article/" + id, null, null));
        var form = new LinkedMultiValueMap<String, Object>();
        form.add("file", new ByteArrayResource("测试知识：深呼吸可帮助缓解紧张。".getBytes(StandardCharsets.UTF_8)) {
            @Override public String getFilename() { return "knowledge.txt"; }
        });
        HttpHeaders headers = headers(admin.token); headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        long document = ok(http.exchange("/api/knowledge-document/upload", HttpMethod.POST, new HttpEntity<>(form, headers), JsonNode.class)).path("id").asLong();
        assertThat(ok(call(HttpMethod.GET, "/api/knowledge-document/list", null, admin.token)).size()).isGreaterThanOrEqualTo(1);
        String stored = jdbc.queryForObject("SELECT stored_path FROM knowledge_document WHERE id=?", String.class, document);
        assertThat(call(HttpMethod.GET, "/uploads/" + stored, null, null).getStatusCode().value()).isIn(401, 403);
        ok(call(HttpMethod.DELETE, "/api/knowledge-document/" + document, null, admin.token));
        ok(call(HttpMethod.DELETE, "/api/knowledge/article/" + id, null, admin.token));
        assertThat(ok(call(HttpMethod.GET, "/api/data-analytics/overview", null, admin.token)).has("systemOverview")).isTrue();
        assertThat(ok(call(HttpMethod.GET, "/api/data-analytics/trace-stats", null, admin.token)).has("latency")).isTrue();
    }

    @Test void weeklyMoodCreatesAnActionableAdminReminderWithoutDisclosingDiaryContent() {
        Account user = fixtureAccount(1), admin = admin();
        var start = java.time.LocalDate.now().minusDays(10);
        for (int day = 0; day < 8; day++) {
            ok(call(HttpMethod.POST, "/api/emotion-diary",
                    Map.of("diaryDate", start.plusDays(day).toString(), "moodScore", 5, "diaryContent", "private entry"), user.token));
        }
        var alerts = ok(call(HttpMethod.GET, "/api/crisis/alerts?status=pending", null, admin.token));
        var matching = alerts.findParents("userId").stream().filter(row -> row.path("userId").asLong() == user.id).toList();
        assertThat(matching).hasSize(1);
        JsonNode alert = matching.get(0);
        assertThat(alert.path("reason").asText()).isEqualTo("此用户连续一周心情低于60分");
        assertThat(alert.path("level").asText()).isEqualTo("concern");
        assertThat(alert.path("detectionMode").asText()).isEqualTo("weekly_mood");
        assertThat(alert.toString()).doesNotContain("private entry");
        String path = "/api/crisis/alerts/" + alert.path("id").asLong();
        assertThat(ok(call(HttpMethod.GET, path + "/messages", null, admin.token)).size()).isZero();
        assertThat(call(HttpMethod.GET, "/api/crisis/alerts", null, user.token).getBody().path("code").asText()).isNotEqualTo("200");
        ok(call(HttpMethod.PUT, path + "/handle", Map.of("note", "已联系用户"), admin.token));
        assertThat(jdbc.queryForObject("SELECT status FROM crisis_alert WHERE user_id=?", String.class, user.id)).isEqualTo("handled");
    }

    @Test void crisisContactAccessIsAuditedAndSuperAdminPermissionsRefreshImmediately() {
        Account victim = register(), admin = admin();
        String session = ok(call(HttpMethod.POST, "/api/psychological-chat/session/start", Map.of("initialMessage", "你好"), victim.token)).path("sessionId").asText();
        long sessionId = Long.parseLong(session.replace("session_", ""));
        jdbc.update("INSERT INTO crisis_alert(user_id,session_id,level,reason,excerpt,user_snapshot) VALUES(?,?,'alert','测试预警','测试触发片段',?)", victim.id, sessionId, victim.name);
        long alert = jdbc.queryForObject("SELECT MAX(id) FROM crisis_alert WHERE user_id=?", Long.class, victim.id);
        assertThat(ok(call(HttpMethod.GET, "/api/crisis/alerts/pending-count", null, admin.token)).path("count").asLong()).isGreaterThanOrEqualTo(1);
        ok(call(HttpMethod.GET, "/api/crisis/alerts/" + alert + "/messages", null, admin.token));
        assertThat(ok(call(HttpMethod.GET, "/api/crisis/alerts/" + alert + "/contact", null, admin.token)).path("userId").asLong()).isEqualTo(victim.id);
        assertThat(ok(call(HttpMethod.GET, "/api/privacy/access-logs", null, victim.token)).size()).isGreaterThanOrEqualTo(2);
        assertThat(call(HttpMethod.GET, "/api/crisis/contact-views", null, admin.token).getBody().path("code").asText()).isNotEqualTo("200");
        jdbc.update("UPDATE `user` SET is_super_admin=1 WHERE id=?", admin.id);
        ok(call(HttpMethod.GET, "/api/crisis/contact-views", null, admin.token));
        ok(call(HttpMethod.GET, "/api/psychological-chat/sessions/" + sessionId + "/messages", null, admin.token));
        jdbc.update("UPDATE `user` SET is_super_admin=0 WHERE id=?", admin.id);
        assertThat(call(HttpMethod.GET, "/api/psychological-chat/sessions/" + sessionId + "/messages", null, admin.token).getBody().path("code").asText()).isNotEqualTo("200");
        ok(call(HttpMethod.PUT, "/api/crisis/alerts/" + alert + "/handle", Map.of("note", "已联系", "referral", "心理中心"), admin.token));
        assertThat(jdbc.queryForObject("SELECT status FROM crisis_alert WHERE id=?", String.class, alert)).isEqualTo("handled");
        ok(call(HttpMethod.PUT, "/api/crisis/alerts/" + alert + "/unhandle", null, admin.token));
        assertThat(jdbc.queryForObject("SELECT status FROM crisis_alert WHERE id=?", String.class, alert)).isEqualTo("pending");
    }

    @Test void analyticsCountsRegistrationsAtDifferentTimesOfTheSameDay() {
        Account first = register(), second = register(), admin = admin();
        var day = java.time.LocalDate.now().minusDays(5);
        int previousRegistrations = jdbc.queryForObject("SELECT COUNT(*) FROM `user` WHERE DATE(created_at)=?", Integer.class,
                java.sql.Date.valueOf(day));
        jdbc.update("UPDATE `user` SET created_at=? WHERE id=?", java.sql.Timestamp.valueOf(day.atTime(9, 10, 11)), first.id);
        jdbc.update("UPDATE `user` SET created_at=? WHERE id=?", java.sql.Timestamp.valueOf(day.atTime(17, 22, 33)), second.id);
        JsonNode activity = ok(call(HttpMethod.GET, "/api/data-analytics/overview", null, admin.token)).path("userActivity");
        JsonNode matchingDay = null;
        for (JsonNode row : activity) if (row.path("date").asText().equals(day.toString())) matchingDay = row;
        assertThat(matchingDay).isNotNull();
        assertThat(matchingDay.path("newUsers").asInt()).isEqualTo(previousRegistrations + 2);
    }

    @Test void schemaInitializationPreservesExistingCategoryDataAndHealthChecksWork() throws Exception {
        ok(call(HttpMethod.GET, "/api/health/live", null, null));
        ok(call(HttpMethod.GET, "/api/health/ready", null, null));
        jdbc.update("UPDATE knowledge_category SET category_name='测试分类保留' WHERE id=5");
        schema.run();
        assertThat(jdbc.queryForObject("SELECT category_name FROM knowledge_category WHERE id=5", String.class)).isEqualTo("测试分类保留");
    }

    @Test void retentionKeepsExactBoundariesAndDeletesExpiredParentsAndTheirPrivateChildren() {
        atFixedDatabaseTime(() -> {
            long user = syntheticUser();
            long expired = insert("INSERT INTO consultation_session(user_id,session_title,started_at) VALUES(?,'expired',DATE_SUB(NOW(),INTERVAL 365 DAY)-INTERVAL 1 SECOND)", user);
            long boundary = insert("INSERT INTO consultation_session(user_id,session_title,started_at) VALUES(?,'boundary',DATE_SUB(NOW(),INTERVAL 365 DAY))", user);
            long current = insert("INSERT INTO consultation_session(user_id,session_title) VALUES(?,'current')", user);
            for (long session : List.of(expired, boundary, current)) {
                insert("INSERT INTO consultation_message(session_id,sender_type,content) VALUES(?,1,'synthetic retention fixture')", session);
            }
            insert("INSERT INTO crisis_alert(user_id,session_id,created_at) VALUES(?,?,DATE_SUB(NOW(),INTERVAL 365 DAY)-INTERVAL 1 SECOND)", user, current);
            insert("INSERT INTO crisis_alert(user_id,session_id) VALUES(?,?)", user, expired);
            long boundaryAlert = insert("INSERT INTO crisis_alert(user_id,session_id,created_at) VALUES(?,?,DATE_SUB(NOW(),INTERVAL 365 DAY))", user, boundary);
            long currentAlert = insert("INSERT INTO crisis_alert(user_id,session_id) VALUES(?,?)", user, current);
            trace(user, current, "DATE_SUB(NOW(),INTERVAL 365 DAY)-INTERVAL 1 SECOND");
            trace(user, expired, "NOW()");
            long boundaryTrace = trace(user, boundary, "DATE_SUB(NOW(),INTERVAL 365 DAY)");
            long currentTrace = trace(user, current, "NOW()");
            insert("INSERT INTO emotion_diary(user_id,diary_date,mood_score) VALUES(?,DATE_SUB(CURDATE(),INTERVAL 731 DAY),5)", user);
            long boundaryDiary = insert("INSERT INTO emotion_diary(user_id,diary_date,mood_score) VALUES(?,DATE_SUB(CURDATE(),INTERVAL 730 DAY),5)", user);
            long currentDiary = insert("INSERT INTO emotion_diary(user_id,diary_date,mood_score) VALUES(?,DATE_SUB(CURDATE(),INTERVAL 729 DAY),5)", user);
            for (String table : List.of("admin_access_log", "admin_contact_view_log")) {
                audit(table, user, user, "DATE_SUB(NOW(),INTERVAL 730 DAY)-INTERVAL 1 SECOND");
                audit(table, user, user, "DATE_SUB(NOW(),INTERVAL 730 DAY)");
                audit(table, user, user, "NOW()");
            }
            insert("INSERT INTO user_memory(user_id,track,content,assertion,category,created_at) VALUES(?,'episodic','synthetic retained memory','fact','fact',DATE_SUB(NOW(),INTERVAL 1000 DAY))", user);
            insert("INSERT INTO user_privacy_consent(user_id,policy_version,consented_at) VALUES(?,'synthetic',DATE_SUB(NOW(),INTERVAL 1000 DAY))", user);

            privacy.purgeExpiredData();

            assertThat(ids("consultation_session", "user_id", user)).containsExactly(boundary, current);
            assertThat(jdbc.queryForList("SELECT session_id FROM consultation_message WHERE session_id IN (?,?,?) ORDER BY session_id", Long.class, expired, boundary, current)).containsExactly(boundary, current);
            assertThat(ids("crisis_alert", "user_id", user)).containsExactly(boundaryAlert, currentAlert);
            assertThat(ids("chat_trace", "user_id", user)).containsExactly(boundaryTrace, currentTrace);
            assertThat(ids("emotion_diary", "user_id", user)).containsExactly(boundaryDiary, currentDiary);
            for (String table : List.of("admin_access_log", "admin_contact_view_log")) {
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE target_user_id=?", Long.class, user)).isEqualTo(2);
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE target_user_id=? AND viewed_at=DATE_SUB(NOW(),INTERVAL 730 DAY)", Long.class, user)).isOne();
            }
            assertThat(ids("user_memory", "user_id", user)).hasSize(1);
            assertThat(ids("user_privacy_consent", "user_id", user)).hasSize(1);
        });
    }

    @Test void overdueAlertsEscalateOncePerDeadlineAndKeepTheirFirstOrigin() {
        atFixedDatabaseTime(() -> {
            long user = syntheticUser();
            long session = insert("INSERT INTO consultation_session(user_id,session_title) VALUES(?,'synthetic escalation')", user);
            long concern = alert(user, session, "concern", "pending", null, "NOW()-INTERVAL 1 SECOND");
            long alert = alert(user, session, "alert", "pending", "concern", "NOW()-INTERVAL 1 SECOND");
            long highest = alert(user, session, "crisis", "pending", null, "NOW()-INTERVAL 1 SECOND");
            long handled = alert(user, session, "concern", "handled", null, "NOW()-INTERVAL 1 SECOND");
            long future = alert(user, session, "concern", "pending", null, "NOW()+INTERVAL 1 DAY");
            long exact = alert(user, session, "concern", "pending", null, "NOW()");
            jdbc.update("UPDATE crisis_alert SET handled_by=?,handled_at=NOW(),handle_note='synthetic handled',referral='synthetic referral' WHERE id=?", user, handled);
            Map<String, Object> handledBefore = jdbc.queryForMap("SELECT * FROM crisis_alert WHERE id=?", handled);

            assertThat(crisis.escalateOverdueAlerts()).isGreaterThanOrEqualTo(2);
            assertAlert(concern, "alert", "concern", 1440);
            assertAlert(alert, "crisis", "concern", 30);
            assertAlert(highest, "crisis", "crisis", 30);
            assertThat(jdbc.queryForMap("SELECT * FROM crisis_alert WHERE id=?", handled)).isEqualTo(handledBefore);
            assertThat(jdbc.queryForObject("SELECT level FROM crisis_alert WHERE id=?", String.class, future)).isEqualTo("concern");
            assertThat(jdbc.queryForObject("SELECT escalated_at FROM crisis_alert WHERE id=?", Object.class, exact)).isNull();
            assertThat(crisis.escalateOverdueAlerts()).isZero();

            jdbc.update("UPDATE crisis_alert SET due_at=NOW()-INTERVAL 1 SECOND WHERE id=?", concern);
            assertThat(crisis.escalateOverdueAlerts()).isOne();
            assertAlert(concern, "crisis", "concern", 30);
        });
    }

    @Test void accountErasureRemovesEveryPrivateRecordAndBothSidesOfAdministratorAudits() {
        transaction.executeWithoutResult(status -> {
            status.setRollbackOnly();
            long victim = syntheticUser(), other = syntheticUser(), administrator = syntheticUser();
            long session = insert("INSERT INTO consultation_session(user_id,session_title) VALUES(?,'synthetic account erasure')", victim);
            long otherSession = insert("INSERT INTO consultation_session(user_id,session_title) VALUES(?,'synthetic preserved session')", other);
            insert("INSERT INTO consultation_message(session_id,sender_type,content) VALUES(?,1,'synthetic private message')", session);
            insert("INSERT INTO consultation_message(session_id,sender_type,content) VALUES(?,1,'synthetic preserved message')", otherSession);
            trace(victim, session, "NOW()");
            insert("INSERT INTO emotion_diary(user_id,diary_date,mood_score) VALUES(?,CURDATE(),5)", victim);
            insert("INSERT INTO user_memory(user_id,track,content,assertion,category) VALUES(?,'semantic','synthetic private memory','fact','fact')", victim);
            insert("INSERT INTO user_privacy_consent(user_id,policy_version) VALUES(?,'synthetic')", victim);
            alert(victim, session, "alert", "pending", null, "NOW()+INTERVAL 1 DAY");
            long absentSession = Long.MAX_VALUE - victim;
            assertThat(ids("consultation_session", "id", absentSession)).isEmpty();
            long historicalOrphan = alert(victim, absentSession, "crisis", "handled", null, "NOW()");
            long preservedAlert = alert(other, otherSession, "concern", "pending", null, "NOW()+INTERVAL 1 DAY");
            for (String table : List.of("admin_access_log", "admin_contact_view_log")) {
                audit(table, administrator, victim, "NOW()");
                audit(table, victim, other, "NOW()");
                audit(table, administrator, other, "NOW()");
            }

            asUser(victim, privacy::deleteAccount);

            assertThat(ids("`user`", "id", victim)).isEmpty();
            for (String table : List.of("consultation_session", "chat_trace", "crisis_alert", "emotion_diary", "user_memory", "user_privacy_consent")) {
                assertThat(ids(table, "user_id", victim)).as(table).isEmpty();
            }
            assertThat(ids("consultation_message", "session_id", session)).isEmpty();
            assertThat(ids("crisis_alert", "id", historicalOrphan)).isEmpty();
            assertThat(ids("consultation_message", "session_id", otherSession)).hasSize(1);
            assertThat(ids("crisis_alert", "id", preservedAlert)).hasSize(1);
            assertThat(ids("`user`", "id", other)).hasSize(1);
            for (String table : List.of("admin_access_log", "admin_contact_view_log")) {
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE admin_id=? OR target_user_id=?", Long.class, victim, victim)).isZero();
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE admin_id=? AND target_user_id=?", Long.class, administrator, other)).isOne();
            }
            asUser(victim, () -> assertThatThrownBy(() -> privacy.saveConsent(null, true, "synthetic"))
                    .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getCode()).isEqualTo("401")));
            assertThatThrownBy(() -> privacy.recordAdminAccess(administrator, victim, "session", session, "read", null, null))
                    .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getCode()).isEqualTo("404"));
            assertThatThrownBy(() -> privacy.recordAdminAccess(victim, other, "session", otherSession, "read", null, null))
                    .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getCode()).isEqualTo("404"));
        });
    }

    @Test void concurrentConsentCannotRecreateRecordsAfterAccountErasure() throws Exception {
        long victim = syntheticUser();
        var workers = Executors.newFixedThreadPool(2);
        try (var blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);
            try (var lock = blocker.prepareStatement("SELECT id FROM `user` WHERE id=? FOR UPDATE")) {
                lock.setLong(1, victim);
                try (var row = lock.executeQuery()) { assertThat(row.next()).isTrue(); }
            }
            CountDownLatch started = new CountDownLatch(2);
            CompletableFuture<Void> deletion = CompletableFuture.runAsync(() -> {
                started.countDown();
                asUser(victim, privacy::deleteAccount);
            }, workers);
            CompletableFuture<Void> consent = CompletableFuture.runAsync(() -> {
                started.countDown();
                asUser(victim, () -> {
                    try { privacy.saveConsent(null, true, "synthetic-race"); }
                    catch (BusinessException deleted) { assertThat(deleted.getCode()).isEqualTo("401"); }
                });
            }, workers);
            try {
                assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            } finally {
                blocker.commit();
            }
            deletion.get(15, TimeUnit.SECONDS);
            consent.get(15, TimeUnit.SECONDS);
            assertThat(ids("`user`", "id", victim)).isEmpty();
            assertThat(ids("user_privacy_consent", "user_id", victim)).isEmpty();
        } finally {
            workers.shutdownNow();
            assertThat(workers.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
            deleteSyntheticUser(victim);
        }
    }

    private void atFixedDatabaseTime(Runnable action) {
        transaction.executeWithoutResult(status -> {
            status.setRollbackOnly();
            // Pin NOW and CURDATE on the transaction's connection for exact retention deadlines.
            long timestamp = Instant.now().getEpochSecond();
            jdbc.execute("SET timestamp=" + timestamp);
            try {
                assertThat(jdbc.queryForObject("SELECT UNIX_TIMESTAMP(NOW())", Long.class)).isEqualTo(timestamp);
                action.run();
            } finally {
                jdbc.execute("SET timestamp=0");
            }
        });
    }

    private long syntheticUser() {
        String name = "it_" + UUID.randomUUID().toString().replace("-", "");
        return insert("INSERT INTO `user`(username,email,password,user_type,status) VALUES(?,?,'integration-fixture-no-login',2,1)", name, name + "@example.test");
    }

    private long insert(String sql, Object... args) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            var statement = connection.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS);
            for (int index = 0; index < args.length; index++) statement.setObject(index + 1, args[index]);
            return statement;
        }, key);
        assertThat(key.getKey()).isNotNull();
        return key.getKey().longValue();
    }

    private List<Long> ids(String table, String column, long value) {
        return jdbc.queryForList("SELECT id FROM " + table + " WHERE " + column + "=? ORDER BY id", Long.class, value);
    }

    private long trace(long user, long session, String createdAt) {
        return insert("INSERT INTO chat_trace(request_id,user_id,session_id,current_state,created_at) VALUES(?,?,?,'completed'," + createdAt + ")",
                UUID.randomUUID().toString().replace("-", ""), user, session);
    }

    private long alert(long user, long session, String level, String status, String origin, String dueAt) {
        return insert("INSERT INTO crisis_alert(user_id,session_id,level,status,escalated_from,due_at) VALUES(?,?,?,?,?," + dueAt + ")", user, session, level, status, origin);
    }

    private void audit(String table, long administrator, long target, String viewedAt) {
        if (table.equals("admin_access_log")) {
            insert("INSERT INTO admin_access_log(admin_id,target_user_id,resource_type,action,viewed_at) VALUES(?,?,'session','read'," + viewedAt + ")", administrator, target);
        } else {
            insert("INSERT INTO admin_contact_view_log(admin_id,target_user_id,viewed_at) VALUES(?,?," + viewedAt + ")", administrator, target);
        }
    }

    private void assertAlert(long id, String level, String origin, int minutes) {
        Map<String, Object> row = jdbc.queryForMap("SELECT level,escalated_from,TIMESTAMPDIFF(MINUTE,NOW(),due_at) AS remaining_minutes FROM crisis_alert WHERE id=?", id);
        assertThat(row.get("level")).isEqualTo(level);
        assertThat(row.get("escalated_from")).isEqualTo(origin);
        assertThat(((Number) row.get("remaining_minutes")).intValue()).isEqualTo(minutes);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM crisis_alert WHERE id=? AND escalated_at=NOW()", Long.class, id)).isOne();
    }

    private void asUser(long user, Runnable action) {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(user, null,
                List.of(new SimpleGrantedAuthority("ROLE_2"))));
        try { action.run(); }
        finally { SecurityContextHolder.clearContext(); }
    }

    private void deleteSyntheticUser(long user) {
        jdbc.update("DELETE m FROM consultation_message m INNER JOIN consultation_session s ON s.id=m.session_id WHERE s.user_id=?", user);
        for (String table : List.of("consultation_session", "chat_trace", "crisis_alert", "emotion_diary", "user_memory", "user_privacy_consent")) {
            jdbc.update("DELETE FROM " + table + " WHERE user_id=?", user);
        }
        for (String table : List.of("admin_access_log", "admin_contact_view_log")) {
            jdbc.update("DELETE FROM " + table + " WHERE admin_id=? OR target_user_id=?", user, user);
        }
        jdbc.update("DELETE FROM `user` WHERE id=? AND LEFT(username,3)='it_'", user);
    }

    private Account register() {
        String name = "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        JsonNode user = ok(call(HttpMethod.POST, "/api/user/add", Map.of("username", name, "email", name + "@example.test",
                "password", "test-password-123", "confirmPassword", "test-password-123",
                "securityQuestion", "测试问题", "securityAnswer", "Answer", "userType", 2), null));
        assertThat(user.path("userType").asInt()).isEqualTo(1);
        assertThat(user.has("securityAnswer")).isFalse();
        JsonNode login = ok(call(HttpMethod.POST, "/api/user/login", Map.of("username", name, "password", "test-password-123"), null));
        return new Account(user.path("id").asLong(), name, login.path("token").asText());
    }

    private Account admin() { return fixtureAccount(2); }

    private Account fixtureAccount(int userType) {
        String name = "a" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        jdbc.update("INSERT INTO `user`(username,email,password,nickname,user_type,status) VALUES(?,?,?,'测试账号',?,1)",
                name, name + "@example.test", new BCryptPasswordEncoder().encode("test-password-123"), userType);
        JsonNode login = ok(call(HttpMethod.POST, "/api/user/login", Map.of("username", name, "password", "test-password-123"), null));
        return new Account(login.path("userInfo").path("id").asLong(), name, login.path("token").asText());
    }
    private HttpHeaders headers(String token) { HttpHeaders h = new HttpHeaders(); if (token != null) h.setBearerAuth(token); h.setContentType(MediaType.APPLICATION_JSON); return h; }
    private ResponseEntity<JsonNode> call(HttpMethod method, String path, Object body, String token) {
        return http.exchange(path, method, new HttpEntity<>(body, headers(token)), JsonNode.class);
    }
    private JsonNode ok(ResponseEntity<JsonNode> response) {
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().path("code").asText()).withFailMessage(response.getBody().toString()).isEqualTo("200");
        return response.getBody().path("data");
    }
    private record Account(long id, String name, String token) {}
}

