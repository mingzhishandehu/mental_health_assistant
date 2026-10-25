package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.*;

class DiaryPersistenceTest {
    private JdbcTemplate jdbc;
    private AppDataService data;

    @BeforeEach void setUp() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", ""));
        jdbc.execute("CREATE TABLE `user` (id BIGINT PRIMARY KEY)");
        jdbc.update("INSERT INTO `user` VALUES (42)");
        jdbc.execute("CREATE TABLE emotion_diary(id BIGINT AUTO_INCREMENT PRIMARY KEY,user_id BIGINT,diary_date DATE,mood_score INT,"
                + "dominant_emotion VARCHAR(50),emotion_triggers VARCHAR(1000),diary_content VARCHAR(2000),sleep_quality INT,stress_level INT,ai_emotion_analysis VARCHAR(4000))");
        data = new AppDataService(jdbc);
        EmotionService emotion = mock(EmotionService.class);
        when(emotion.analyze(anyList())).thenAnswer(invocation -> Map.of("suggestion", invocation.<List<String>>getArgument(0).get(0)));
        ReflectionTestUtils.setField(data, "emotionService", emotion);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(42L, null,
                List.of(new SimpleGrantedAuthority("ROLE_1"))));
    }

    @AfterEach void tearDown() { SecurityContextHolder.clearContext(); }

    @Test void eachSubmissionOnTheSameDayKeepsItsOwnContentAndAnalysis() {
        data.addDiary(Map.of("diaryDate", "2026-10-15", "moodScore", 5, "diaryContent", "上午散步"));
        data.addDiary(Map.of("diaryDate", "2026-10-15", "moodScore", 8, "diaryContent", "傍晚见到朋友"));
        assertEquals(2, jdbc.queryForObject("SELECT COUNT(*) FROM emotion_diary WHERE user_id=42", Integer.class));
        String morning = jdbc.queryForObject("SELECT ai_emotion_analysis FROM emotion_diary WHERE diary_content='上午散步'", String.class);
        String evening = jdbc.queryForObject("SELECT ai_emotion_analysis FROM emotion_diary WHERE diary_content='傍晚见到朋友'", String.class);
        assertTrue(morning.contains("上午散步"));
        assertFalse(morning.contains("傍晚见到朋友"));
        assertTrue(evening.contains("傍晚见到朋友"));
    }

    @Test void acceptsIntegralNumericStringsAndEmptyOptionalScores() {
        Map<String, Object> diary = new HashMap<>(Map.of("diaryDate", "2026-10-15", "moodScore", "6.0", "sleepQuality", ""));
        diary.put("stressLevel", null);
        data.addDiary(diary);
        assertEquals(6, jdbc.queryForObject("SELECT mood_score FROM emotion_diary", Integer.class));
        assertNull(jdbc.queryForObject("SELECT sleep_quality FROM emotion_diary", Integer.class));
        assertNull(jdbc.queryForObject("SELECT stress_level FROM emotion_diary", Integer.class));
    }

    @ParameterizedTest
    @ValueSource(strings = {"not-a-number", "3.5", "0", "11", "NaN"})
    void invalidMoodScoreDoesNotWriteADiary(String score) {
        assertThrows(BusinessException.class, () -> data.addDiary(Map.of("diaryDate", "2026-10-15", "moodScore", score)));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM emotion_diary", Integer.class));
    }

    @Test void impossibleDatesAndOutOfRangeOptionalScoresDoNotWriteADiary() {
        assertThrows(BusinessException.class, () -> data.addDiary(Map.of("diaryDate", "2026-02-30", "moodScore", 5)));
        assertThrows(BusinessException.class, () -> data.addDiary(Map.of("diaryDate", "2026-10-15", "moodScore", 5, "sleepQuality", 7)));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM emotion_diary", Integer.class));
    }
}
