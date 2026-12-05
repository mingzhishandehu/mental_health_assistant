package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Date;
import java.time.LocalDate;
import java.util.HashSet;

@Service
public class DiaryEntryService {
    private final JdbcTemplate jdbcTemplate;

    public DiaryEntryService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Transactional
    public long save(long userId, Date diaryDate, int score, String dominant, String triggers,
                     String content, Integer sleepQuality, Integer stressLevel) {
        if (!lockUser(userId)) throw new BusinessException("账户不存在");
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbcTemplate.update(connection -> {
            var statement = connection.prepareStatement("INSERT INTO emotion_diary(user_id, diary_date, mood_score, dominant_emotion, emotion_triggers, diary_content, sleep_quality, stress_level) VALUES(?,?,?,?,?,?,?,?)",
                    java.sql.Statement.RETURN_GENERATED_KEYS);
            statement.setLong(1, userId);
            statement.setDate(2, diaryDate);
            statement.setInt(3, score);
            statement.setString(4, dominant);
            statement.setString(5, triggers);
            statement.setString(6, content);
            statement.setObject(7, sleepQuality);
            statement.setObject(8, stressLevel);
            return statement;
        }, keys);
        Number diaryId = keys.getKey();
        if (diaryId == null) throw new BusinessException("日记保存失败");
        if (score < 6) checkWeek(userId, diaryDate.toLocalDate());
        return diaryId.longValue();
    }

    @Transactional
    public void review(long userId, LocalDate date) {
        if (lockUser(userId)) checkWeek(userId, date);
    }

    private boolean lockUser(long userId) {
        // 同一用户的日记写入和补查串行，防止两个请求同时创建提醒。
        return !jdbcTemplate.queryForList("SELECT id FROM `user` WHERE id=? FOR UPDATE", userId).isEmpty();
    }

    private void checkWeek(long userId, LocalDate date) {
        var lowDays = new HashSet<>(jdbcTemplate.query("""
                SELECT diary_date FROM emotion_diary
                WHERE user_id=? AND diary_date<=CURRENT_DATE
                GROUP BY diary_date HAVING MAX(mood_score)<6
                """, (rs, row) -> rs.getDate(1).toLocalDate(), userId));
        if (!lowDays.contains(date)) return;
        LocalDate start = date;
        LocalDate end = date;
        while (lowDays.contains(start.minusDays(1))) start = start.minusDays(1);
        while (lowDays.contains(end.plusDays(1))) end = end.plusDays(1);
        LocalDate seventhDay = start.plusDays(6);
        if (end.isBefore(seventhDay)) return;

        Integer previous = jdbcTemplate.queryForObject("""
                SELECT COUNT(*) FROM crisis_alert WHERE user_id=? AND mood_week_end BETWEEN ? AND ?
                """, Integer.class, userId, Date.valueOf(start), Date.valueOf(end));
        if (previous != null && previous > 0) return;
        jdbcTemplate.update("""
                INSERT INTO crisis_alert(user_id, level, reason, user_snapshot, detection_mode, mood_week_end)
                SELECT id, 'concern', '此用户连续一周心情低于60分', COALESCE(NULLIF(nickname,''),username),
                       'weekly_mood', ? FROM `user` WHERE id=? AND user_type=1
                """, Date.valueOf(seventhDay), userId);
    }
}
