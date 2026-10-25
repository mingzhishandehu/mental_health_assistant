package org.example.aispingboot.service;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class MemoryLegacyParityTest {
    private static final LocalDate REFERENCE=LocalDate.of(2026,10,2);
    private static final LocalDateTime NOW=REFERENCE.atStartOfDay();
    private static Map<String,Object> memory(String track,double score,int age,int uses,int mentions,Integer lastUsed) {
        Map<String,Object> row=new HashMap<>();row.put("track",track);row.put("score",score);row.put("createdAt",NOW.minusDays(age));
        row.put("useCount",uses);row.put("mentionCount",mentions);if(lastUsed!=null)row.put("lastUsedAt",NOW.minusDays(lastUsed));return row;
    }
    private static double score(String track,double score,int age,int uses,int mentions,Integer lastUsed) {
        return MemoryService.effectiveScore(memory(track,score,age,uses,mentions,lastUsed),NOW);
    }
    private static void date(String hint,String expected) {
        assertEquals(expected==null?null:LocalDate.parse(expected),MemoryService.resolveTimeHint(hint,REFERENCE),hint);
    }

    @Test void yesterdayBeforeYesterdayAndToday() { date("昨天","2026-10-01");date("前天","2026-09-30");date("今天","2026-10-02"); }
    @Test void daysAgo() { date("3天前","2026-09-29");date("10 天前","2026-09-22"); }
    @Test void lastWeekAndChineseWeeksAgo() { date("上周","2026-09-25");date("两周前","2026-09-18"); }
    @Test void previousMonthAndMonthsAgo() { date("上个月","2026-09-02");date("3个月前","2026-07-02"); }
    @Test void halfAMonth() { date("半个月前","2026-09-17"); }
    @Test void recentTwoWeeksHasAKnownStartingDate() { date("最近两周","2026-09-18"); }
    @Test void genuinelyVagueHintsRemainAvailableAsHints() { for(String hint:List.of("最近","这段时间","一直以来","前阵子",""))date(hint,null);date(null,null); }
    @Test void monthWithoutYearMeansTheMostRecentOccurrence() { date("3月","2026-03-01");date("12月","2025-12-01"); }
    @Test void explicitDatesAndMonths() { date("2025年3月15日","2025-03-15");date("2026年9月","2026-09-01");date("9月20日","2026-09-20"); }
    @Test void previousYear() { date("去年","2025-10-02"); }
    @Test void incomprehensibleHintsDoNotThrow() { date("某个时候",null);date("很久很久",null); }

    @Test void freshUnusedMemoryKeepsItsOriginalScore() { assertEquals(0.8,score("episodic",0.8,0,0,1,null)); }
    @Test void idleTimeUsesLastUseBeforeCreationTime() {
        assertEquals(10,MemoryService.idleDays(memory("episodic",0.8,10,0,1,null),NOW));
        assertEquals(3,MemoryService.idleDays(memory("episodic",0.8,100,0,1,3),NOW));
    }
    @Test void episodicHalfLifeIsSixtyDays() { assertEquals(0.4,score("episodic",0.8,60,0,1,null)); }
    @Test void semanticMemoryDoesNotDecayEvenAfterTenYears() {
        assertEquals(score("semantic",0.8,0,0,1,null),score("semantic",0.8,365,0,1,null));
        assertEquals(0.9,score("semantic",0.9,3650,0,1,null));
    }
    @Test void onlyEpisodicMemoryDecays() { assertTrue(score("episodic",0.8,365,0,1,null)<score("episodic",0.8,0,0,1,null)); }
    @Test void decayHasAThirtyPercentFloor() { assertEquals(0.24,score("episodic",0.8,3650,0,1,null)); }
    @Test void useBonusAndMentionBonusEachStopAfterFive() {
        assertTrue(score("episodic",0.5,0,3,1,null)>score("episodic",0.5,0,0,1,null));
        assertEquals(score("episodic",0.5,0,99,1,null),score("episodic",0.5,0,5,1,null));
        assertEquals(score("episodic",0.5,0,0,99,null),score("episodic",0.5,0,0,6,null));
    }
    @Test void usingOldMemoryResetsItsDecayAnchor() {
        assertTrue(score("episodic",0.8,300,10,1,1)>0.8*1.1);
        assertTrue(score("episodic",0.8,300,0,1,null)<0.4);
    }
    @Test void effectiveScoresNeverExceedOneAndRoundToFourDecimals() {
        assertEquals(1,score("episodic",1,0,99,99,null));
        assertEquals(0.7908,score("episodic",0.8,1,0,1,null));
    }

    private static MemoryService queue() {
        return new MemoryService(mock(JdbcTemplate.class),mock(AiGateway.class),mock(TransactionTemplate.class),new MockEnvironment(),mock(DistributedMemoryLock.class));
    }
    @Test void writesForOneUserRunInOrderAndCleanTheirTail() throws Exception {
        MemoryService memories=queue();CompletableFuture<Void> release=new CompletableFuture<>();CountDownLatch started=new CountDownLatch(1);
        List<String> order=Collections.synchronizedList(new ArrayList<>());
        try{
            CompletableFuture<Void> first=memories.enqueue(1,()->{order.add("A-start");started.countDown();release.join();order.add("A-end");});
            assertTrue(started.await(3,TimeUnit.SECONDS));
            CompletableFuture<Void> second=memories.enqueue(1,()->{order.add("B-start");order.add("B-end");});
            assertEquals(List.of("A-start"),order);release.complete(null);CompletableFuture.allOf(first,second).get(3,TimeUnit.SECONDS);
            assertEquals(List.of("A-start","A-end","B-start","B-end"),order);
            assertEquals(0,memories.pendingWriteUsers());
        }finally{release.complete(null);memories.close();}
    }
    @Test void differentUsersDoNotBlockOneAnother() throws Exception {
        MemoryService memories=queue();CompletableFuture<Void> release=new CompletableFuture<>();CountDownLatch started=new CountDownLatch(1);
        try{
            CompletableFuture<Void> first=memories.enqueue(1,()->{started.countDown();release.join();});assertTrue(started.await(3,TimeUnit.SECONDS));
            CompletableFuture<Void> second=memories.enqueue(2,()->{});second.get(3,TimeUnit.SECONDS);assertFalse(first.isDone());release.complete(null);first.get(3,TimeUnit.SECONDS);
        }finally{release.complete(null);memories.close();}
    }
    @Test void aFailedWriteDoesNotPoisonTheNextTask() throws Exception {
        MemoryService memories=queue();List<String> order=Collections.synchronizedList(new ArrayList<>());
        try{
            CompletableFuture<Void> first=memories.enqueue(3,()->{order.add("failed");throw new IllegalStateException("failed");});
            CompletableFuture<Void> second=memories.enqueue(3,()->order.add("next"));
            assertThrows(Exception.class,()->first.get(3,TimeUnit.SECONDS));second.get(3,TimeUnit.SECONDS);assertEquals(List.of("failed","next"),order);
        }finally{memories.close();}
    }
    @Test void aStuckPredecessorDoesNotPermanentlyBlockTheQueue() throws Exception {
        MemoryService memories=queue();CompletableFuture<Void> release=new CompletableFuture<>();CountDownLatch started=new CountDownLatch(1);
        try{
            CompletableFuture<Void> first=memories.enqueue(5,()->{started.countDown();release.join();});assertTrue(started.await(3,TimeUnit.SECONDS));
            long start=System.nanoTime();memories.enqueue(5,()->{},50).get(3,TimeUnit.SECONDS);
            assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)>=40);assertFalse(first.isDone());release.complete(null);first.get(3,TimeUnit.SECONDS);
        }finally{release.complete(null);memories.close();}
    }
    @Test void invalidatedConversationTokensCannotScheduleNewExtraction() {
        AiGateway ai=mock(AiGateway.class);when(ai.enabled()).thenReturn(true);when(ai.memoryEnabled()).thenReturn(true);when(ai.memoryKey()).thenReturn("key");
        JdbcTemplate jdbc=mock(JdbcTemplate.class);MemoryService memories=new MemoryService(jdbc,ai,mock(TransactionTemplate.class),new MockEnvironment(),mock(DistributedMemoryLock.class));
        try{
            long oldToken=memories.currentGeneration(3);memories.invalidatePending(3);
            memories.captureAsync(3,"旧消息","","conversation_7",oldToken);
            assertEquals(0,memories.pendingWriteUsers());verifyNoInteractions(jdbc);
        }finally{memories.close();}
    }

    @Test void maintenanceStartsAfterThirtySecondsAndThenRunsDaily() throws Exception {
        org.springframework.scheduling.annotation.Scheduled schedule=MemoryService.class.getMethod("maintainAllUsers")
                .getAnnotation(org.springframework.scheduling.annotation.Scheduled.class);
        assertEquals(30_000,schedule.initialDelay());assertEquals(86_400_000,schedule.fixedDelay());
    }
}
