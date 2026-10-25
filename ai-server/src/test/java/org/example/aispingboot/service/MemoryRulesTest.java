package org.example.aispingboot.service;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MemoryRulesTest {
    private final AiGateway ai = mock(AiGateway.class);
    private final MockEnvironment environment = new MockEnvironment();
    private final List<List<Map<String, Object>>> modelRequests = new ArrayList<>();
    private SingleConnectionDataSource dataSource;
    private JdbcTemplate jdbc;
    private MemoryService memories;

    @BeforeEach void setUp() {
        dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:memory_rules_" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE", "sa", "", true);
        jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("""
                CREATE TABLE user_memory (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    user_id BIGINT NOT NULL,
                    track VARCHAR(20) NOT NULL,
                    content VARCHAR(500) NOT NULL,
                    assertion VARCHAR(20) DEFAULT 'fact',
                    category VARCHAR(30) DEFAULT 'fact',
                    occurred_at DATE,
                    occurred_hint VARCHAR(64),
                    score DOUBLE NOT NULL,
                    mention_count INT DEFAULT 1,
                    superseded_by BIGINT,
                    superseded_at TIMESTAMP,
                    source_ids VARCHAR(500),
                    source_conversation_id VARCHAR(128),
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    last_used_at TIMESTAMP,
                    use_count INT DEFAULT 0,
                    archived_at TIMESTAMP,
                    UNIQUE(user_id, track, content)
                )
                """);
        when(ai.memoryBaseUrl()).thenReturn("https://memory.example");
        when(ai.memoryKey()).thenReturn("memory-key");
        when(ai.memoryModel()).thenReturn("memory-model");
        memories = new MemoryService(jdbc, ai, mock(TransactionTemplate.class), environment,
                mock(DistributedMemoryLock.class));
    }

    @AfterEach void tearDown() {
        if (memories != null) memories.close();
        if (dataSource != null) dataSource.destroy();
    }

    @Test void monthDatesAndRelativeMonthsHaveDistinctMeanings() {
        LocalDate today = LocalDate.of(2026, 10, 15);
        assertAll(
                () -> assertEquals(LocalDate.of(2026, 3, 1), MemoryService.resolveTimeHint("3月", today)),
                () -> assertEquals(LocalDate.of(2026, 3, 1), MemoryService.resolveTimeHint("2026年3月", today)),
                () -> assertEquals(LocalDate.of(2025, 12, 1), MemoryService.resolveTimeHint("12月", today)),
                () -> assertEquals(LocalDate.of(2026, 7, 15), MemoryService.resolveTimeHint("3月前", today)),
                () -> assertEquals(LocalDate.of(2026, 7, 15), MemoryService.resolveTimeHint("3个月以前", today)),
                () -> assertEquals(LocalDate.of(2026, 7, 15), MemoryService.resolveTimeHint("持续3个月", today)),
                () -> assertEquals(LocalDate.of(2026, 10, 1), MemoryService.resolveTimeHint("最近两周", today)),
                () -> assertNull(MemoryService.resolveTimeHint("2026年2月30日", today)),
                () -> assertNull(MemoryService.resolveTimeHint("3月以后", today)),
                () -> assertNull(assertDoesNotThrow(() -> MemoryService.resolveTimeHint("999999999999999999999月前", today)))
        );
    }

    @Test void eventsBelowTheDefaultBeliefThresholdAreSavedWithoutConsolidation() {
        modelResponses("fact|goal|0.30|-|用户准备参加职业资格考试\nfact|relationship|0.39|-|用户本周与母亲一起出游");

        memories.captureAndConsolidate(3L, "近期生活", "", "conversation_7");

        assertEquals(2, count(3L, "episodic"));
        assertEquals(0, count(3L, "semantic"));
        assertEquals(1, modelRequests.size());
        assertEquals(List.of(0.30, 0.39), jdbc.queryForList("SELECT score FROM user_memory ORDER BY score", Double.class));
    }

    @Test void configuredBeliefThresholdFiltersTheConsolidationPrompt() {
        environment.withProperty("MEMORY_BELIEF_MIN_SCORE", "0.35");
        modelResponses(
                "fact|relationship|0.34|-|用户本周与母亲一起出游\nfact|goal|0.36|-|用户准备参加职业资格考试",
                "new|fact|goal|0.6|用户计划取得职业资格");

        memories.captureAndConsolidate(3L, "近期生活", "", "conversation_7");

        assertEquals(2, count(3L, "episodic"));
        assertEquals(1, count(3L, "semantic"));
        assertEquals(2, modelRequests.size());
        String consolidation = String.valueOf(modelRequests.get(1).get(1).get("content"));
        assertTrue(consolidation.contains("用户准备参加职业资格考试"));
        assertFalse(consolidation.contains("用户本周与母亲一起出游"));
    }

    @Test void highlySimilarSupersedeRefinesTheExistingBelief() {
        long oldId = insert(3L, "semantic", "用户认为最近与父母沟通存在困难", 0.7, "5,8", 0, 1);
        String wording = "用户认为最近与父母沟通存在一些困难";

        memories.applyNewWording(3L, row(oldId), wording, "perception", List.of(8L, 20L), "supersede", "conversation_7");

        assertEquals(1, count(3L, "semantic"));
        Map<String, Object> refined = row(oldId);
        assertEquals(wording, refined.get("content"));
        assertEquals("perception", refined.get("assertion"));
        assertEquals("5,8,20", refined.get("sourceIds"));
        assertEquals(2, ((Number) refined.get("mentionCount")).intValue());
        assertNull(refined.get("supersededBy"));
    }

    @Test void realSupersessionKeepsSourcesAndCannotLinkToAnotherUsersBelief() {
        long oldId = insert(3L, "semantic", "用户目前居住在北京", 0.45, "4,bad,0,-3,4, 7 ,", 0, 1);
        String wording = "用户已经搬到上海开始新工作";
        long foreignId = insert(4L, "semantic", wording, 0.9, "99", 0, 1);

        memories.applyNewWording(3L, row(oldId), wording, "fact", List.of(7L, 9L), "supersede", "conversation_7");

        long nextId = ((Number) row(oldId).get("supersededBy")).longValue();
        assertNotEquals(foreignId, nextId);
        assertEquals(2, count(3L, "semantic"));
        assertEquals(1, count(4L, "semantic"));
        assertEquals("4,7,9", row(nextId).get("sourceIds"));
        assertEquals(0.6, ((Number) row(nextId).get("score")).doubleValue(), 0.0001);
        assertEquals(3L, ((Number) row(nextId).get("user_id")).longValue());
        assertEquals("99", row(foreignId).get("sourceIds"));
        assertNull(row(foreignId).get("supersededBy"));
    }

    @Test void sourceIdsAreMergedInOrderAndInvalidValuesAreDiscarded() {
        assertEquals("12,4,9", MemoryService.mergeSourceIds("12,nope,0,-1,12, 4 ,9223372036854775808", Arrays.asList(4L, 9L, null, -2L, 0L)));
        assertEquals("9", MemoryService.mergeSourceIds(null, List.of(9L, 9L)));
    }

    @Test void capacityKeepsEightyBeliefsByEffectiveScoreWithinTheUser() {
        for (int i = 0; i < 79; i++) insert(3L, "semantic", "稳定认知" + i, 0.95, null, 0, 1);
        long frequentlyUsed = insert(3L, "semantic", "用户反复提及并常使用的认识", 0.65, null, 5, 6);
        long higherRawScore = insert(3L, "semantic", "用户仅提及一次的认识", 0.75, null, 0, 1);
        long foreignId = insert(4L, "semantic", "另一个用户的认识", 0.1, null, 0, 1);

        memories.maintain(3L);

        assertNull(row(frequentlyUsed).get("archived_at"));
        assertNotNull(row(higherRawScore).get("archived_at"));
        assertNull(row(foreignId).get("archived_at"));
        assertEquals(80, jdbc.queryForObject("SELECT COUNT(*) FROM user_memory WHERE user_id=? AND archived_at IS NULL", Integer.class, 3L));
    }

    @Test void captureDeduplicatesSimilarEventsOnlyWithinOneBatch() {
        modelResponses("fact|goal|0.35|-|用户每周坚持跑步三次\nfact|goal|0.39|-|用户每周坚持跑步四次");

        memories.captureAndConsolidate(3L, "锻炼计划", "", "conversation_7");

        assertEquals(1, count(3L, "episodic"));
        assertEquals("用户每周坚持跑步四次", jdbc.queryForObject("SELECT content FROM user_memory", String.class));
        assertEquals(0.39, jdbc.queryForObject("SELECT score FROM user_memory", Double.class), 0.0001);
        assertEquals(1, modelRequests.size());
    }

    @Test void separateBatchesOnlyMergeExactlyMatchingContent() {
        modelResponses("fact|goal|0.35|-|用户每周坚持跑步三次", "fact|goal|0.36|-|用户每周坚持跑步四次", "fact|goal|0.39|-|用户每周坚持跑步三次");

        memories.captureAndConsolidate(3L, "锻炼计划", "", "conversation_7");
        memories.captureAndConsolidate(3L, "调整锻炼计划", "", "conversation_7");
        memories.captureAndConsolidate(3L, "再次确认锻炼计划", "", "conversation_7");

        assertEquals(2, count(3L, "episodic"));
        Map<String, Object> repeated = jdbc.queryForMap("SELECT score,mention_count FROM user_memory WHERE user_id=? AND content=?", 3L, "用户每周坚持跑步三次");
        assertEquals(2, ((Number) repeated.get("mention_count")).intValue());
        assertEquals(0.39, ((Number) repeated.get("score")).doubleValue(), 0.0001);
        assertEquals(3, modelRequests.size());
    }

    @Test void invalidModelActionsAndNonfiniteScoresDoNotMutateBeliefs() {
        long ownId = insert(3L, "semantic", "用户有稳定的兴趣爱好", 0.7, "12", 0, 1);
        long foreignId = insert(4L, "semantic", "另一用户喜欢阅读", 0.8, "98", 0, 1);
        modelResponses("fact|goal|Infinity|-|无效无限分数事件\nfact|goal|NaN|-|无效非数值事件\nfact|goal|0.8|-|用户开始学习弹奏吉他",
                "-1|refine|fact|非法负编号表述\n0|supersede|fact|非法零编号表述\n999|refine|fact|越界编号表述\n1|delete|fact|不支持的动作");

        memories.captureAndConsolidate(3L, "学习吉他", "", "conversation_7");

        assertEquals(1, count(3L, "episodic"));
        assertEquals(1, count(3L, "semantic"));
        assertEquals("用户有稳定的兴趣爱好", row(ownId).get("content"));
        assertEquals("12", row(ownId).get("sourceIds"));
        assertEquals("另一用户喜欢阅读", row(foreignId).get("content"));
        assertEquals("98", row(foreignId).get("sourceIds"));
    }

    @Test void numberedNewLinesAndPipeSeparatedContentKeepOriginalMeaningAndCategoryFallback() {
        modelResponses("fact|goal|0.805|-|用户计划申请研究生项目",
                "1|NEW|unknown|relationship|0.705|用户计划继续学习|目标是本校");
        memories.captureAndConsolidate(3,"学习计划","","conversation_7");
        assertEquals(1,count(3,"semantic"));
        Map<String,Object> belief=jdbc.queryForMap("SELECT * FROM user_memory WHERE track='semantic'");
        assertEquals("goal",belief.get("category"));
        assertEquals("perception",belief.get("assertion"));
        assertEquals("用户计划继续学习|目标是本校",belief.get("content"));
        assertEquals(0.71,((Number)belief.get("score")).doubleValue(),0.0001);
        assertEquals(0.81,jdbc.queryForObject("SELECT score FROM user_memory WHERE track='episodic'",Double.class),0.0001);
    }

    @Test void captureRetriesTransientFailureButDoesNotRetryInvalidCredentials() {
        when(ai.complete(anyString(),anyString(),anyString(),anyList(),any(),anyMap()))
                .thenThrow(new IllegalStateException("network unavailable"))
                .thenReturn("fact|goal|0.35|-|用户计划每周阅读一本书");
        memories.captureAndConsolidate(3,"阅读计划","","conversation_7");
        assertEquals(1,count(3,"episodic"));
        verify(ai,times(2)).complete(anyString(),anyString(),anyString(),anyList(),any(),anyMap());
        reset(ai);when(ai.memoryBaseUrl()).thenReturn("https://memory.example");when(ai.memoryKey()).thenReturn("key");when(ai.memoryModel()).thenReturn("model");
        when(ai.complete(anyString(),anyString(),anyString(),anyList(),any(),anyMap())).thenThrow(
                org.springframework.web.reactive.function.client.WebClientResponseException.create(401,"Unauthorized",org.springframework.http.HttpHeaders.EMPTY,new byte[0],null));
        assertThrows(RuntimeException.class,()->memories.captureAndConsolidate(3,"新计划","","conversation_7"));
        verify(ai).complete(anyString(),anyString(),anyString(),anyList(),any(),anyMap());
        assertEquals(1,count(3,"episodic"));
    }

    @Test void consolidationFailureKeepsTheAlreadySavedEventAndUsesItsOwnRetryBudget() {
        when(ai.complete(anyString(),anyString(),anyString(),anyList(),any(),anyMap()))
                .thenReturn("fact|goal|0.8|-|用户准备参加职业资格考试")
                .thenThrow(new IllegalStateException("model unavailable"));
        memories.captureAndConsolidate(3,"考试计划","","conversation_7");
        assertEquals(1,count(3,"episodic"));assertEquals(0,count(3,"semantic"));
        verify(ai,times(3)).complete(anyString(),anyString(),anyString(),anyList(),any(),anyMap());
    }

    @Test void recallToolAppliesOriginalBudgetsAndFormatsDataWithoutSystemInstructions() {
        insert(3,"semantic","用户想读研",0.8,"1",0,1);
        insert(3,"episodic","用户昨日参加了考试",0.7,null,0,1);
        insert(4,"semantic","别人的私密记录",0.9,null,0,1);
        jdbc.update("UPDATE user_memory SET category='goal',assertion='perception' WHERE user_id=?",3L);
        String all=memories.recallForTool(3,"");
        assertTrue(all.contains("【长期了解】"));assertTrue(all.contains("（这是用户的主观感受）"));
        assertTrue(all.contains("【最近提到的事】"));assertFalse(all.contains("使用要求"));assertFalse(all.contains("别人的私密记录"));
        assertEquals("「重要的人」这一类下没有查到记录。",memories.recallForTool(3,"relationship"));
        assertEquals("没有「invalid」这个分类。可用分类：fact、relationship、goal、concern、preference",memories.recallForTool(3,"invalid"));
        assertEquals("目前没有关于这位用户的任何记录。",memories.recallForTool(9,"invalid"));
    }

    @Test void maintenanceArchivesOldLowScoreMemoriesAndPreservesSupersededEvidenceAndRecentEvents() {
        long stale=insert(3,"episodic","很久以前的一次普通事件",0.4,null,0,1);
        long recent=insert(3,"episodic","最近发生的一次普通事件",0.3,null,0,1);
        long evidence=insert(3,"semantic","曾经成立的认识",0.1,null,0,1);
        long current=insert(3,"semantic","当前成立的认识",0.8,null,0,1);
        long lowSemantic=insert(3,"semantic","低分历史认识",0.1,null,0,1);
        jdbc.update("UPDATE user_memory SET created_at=DATEADD('DAY',-180,CURRENT_TIMESTAMP) WHERE id IN (?,?,?)",stale,evidence,lowSemantic);
        jdbc.update("UPDATE user_memory SET superseded_by=? WHERE id=?",current,evidence);
        memories.maintain(3);
        assertNotNull(row(stale).get("archived_at"));assertNotNull(row(lowSemantic).get("archived_at"));
        assertNull(row(evidence).get("archived_at"));assertNull(row(recent).get("archived_at"));
    }

    private void modelResponses(String... responses) {
        Deque<String> pending = new ArrayDeque<>(List.of(responses));
        when(ai.complete(anyString(), anyString(), anyString(), anyList(), any(),anyMap())).thenAnswer(invocation -> {
            modelRequests.add(invocation.getArgument(3));
            return pending.removeFirst();
        });
    }

    private long insert(long userId, String track, String content, double score, String sources, int uses, int mentions) {
        jdbc.update("INSERT INTO user_memory(user_id,track,content,score,source_ids,use_count,mention_count) VALUES(?,?,?,?,?,?,?)", userId, track, content, score, sources, uses, mentions);
        return jdbc.queryForObject("SELECT id FROM user_memory WHERE user_id=? AND track=? AND content=?", Long.class, userId, track, content);
    }

    private int count(long userId, String track) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM user_memory WHERE user_id=? AND track=?", Integer.class, userId, track);
    }

    private Map<String, Object> row(long id) {
        return jdbc.queryForMap("SELECT *,source_ids AS sourceIds,superseded_by AS supersededBy,mention_count AS mentionCount FROM user_memory WHERE id=?", id);
    }
}
