package org.example.aispingboot.service;

import org.example.aispingboot.AiService.PsychologicalSupportService;
import org.example.aispingboot.DTO.response.ConsultationMessageResponseDTO;
import org.example.aispingboot.entity.ConsultationMessage;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.transaction.support.TransactionTemplate;
import com.fasterxml.jackson.databind.JsonNode;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Sinks;
import reactor.core.publisher.BaseSubscriber;
import org.reactivestreams.Subscription;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.ArrayList;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ChatMemoryTest {
    private final JdbcTemplate jdbc=mock(JdbcTemplate.class);
    private final ConsultationMessageService messages=mock(ConsultationMessageService.class);
    private final AiGateway ai=mock(AiGateway.class);
    private final MemoryService memory=mock(MemoryService.class);
    private final ChatTools tools=mock(ChatTools.class);
    private final CrisisService crisis=mock(CrisisService.class);
    private final RagService rag=mock(RagService.class);
    private final ObjectMapper mapper=new ObjectMapper();

    private PsychologicalSupportService service(boolean real) {
        when(ai.enabled()).thenReturn(real);
        when(ai.model()).thenReturn("test-model");
        when(jdbc.queryForList("SELECT user_id AS userId FROM consultation_session WHERE id=?",7L)).thenReturn(List.of(Map.of("userId",3L)));
        ConsultationMessageResponseDTO last=new ConsultationMessageResponseDTO();last.setId(9L);last.setSenderType(1);last.setContent("最近压力大");
        when(messages.getLastMessageBySessionId(7L)).thenReturn(last);
        when(messages.getMessageCountBySessionId(7L)).thenReturn(1);
        when(messages.recentMessages(7L,30)).thenReturn(List.of(ConsultationMessage.builder().id(9L).sessionId(7L).senderType(1).content("最近压力大").build()));
        when(memory.recall(3L)).thenReturn(new MemoryService.Recalled(List.of(),List.of(),List.of(),"",""));
        return new PsychologicalSupportService(mock(ConsultationSessionService.class),messages,jdbc,ai,mapper,memory,tools,crisis,rag,mock(EmotionService.class),new MockEnvironment().withProperty("RAG_ENABLED","false"));
    }

    @Test void mockStreamPreservesProtocolPersistsOnceAndScreensWithoutAnApiKey() throws Exception {
        List<ServerSentEvent<String>> events=service(false).streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(10));
        assertNotNull(events);
        assertEquals("start",events.get(0).event());
        assertEquals("done",events.get(events.size()-1).event());
        String reply=events.stream().filter(event->"message".equals(event.event())).map(event->{try{return mapper.readTree(event.data()).path("data").path("content").asText();}catch(Exception exception){throw new RuntimeException(exception);}}).reduce("",String::concat);
        assertTrue(reply.contains("谢谢"));
        verify(messages).saveAimessage(7L,reply,"mock");
        verify(messages,never()).saveUserMessage(anyLong(),anyString(),any());
        verify(crisis).screenMessage(argThat(input->input.userId()==3L&&input.sessionId()==7L&&input.messageId()==9L));
    }

    @Test void foreignSessionCannotBeUsedEvenByAnAuditAdministrator() {
        List<ServerSentEvent<String>> events=service(false).streamPsychologicalChat("session_7","最近压力大",4L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertTrue(events.stream().anyMatch(event->"error".equals(event.event())&&event.data().contains("403")));
        verify(messages,never()).saveUserMessage(anyLong(),anyString(),any());
        verifyNoInteractions(crisis);
    }

    @Test void clientCancellationDoesNotPersistAnIncompleteAssistantReply() {
        List<ServerSentEvent<String>> events=service(false).streamPsychologicalChat("session_7","最近压力大",3L).take(6).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertTrue(events.stream().anyMatch(event->"message".equals(event.event())));
        verify(messages,after(120).never()).saveAimessage(anyLong(),anyString(),anyString());
    }

    @Test void fragmentedToolCallsAreReassembledAndOnlyOneToolRoundIsAllowed() throws Exception {
        PsychologicalSupportService service=service(true);
        List<Map<String,Object>> definitions=List.of(Map.of("type","function"));
        when(tools.definitions()).thenReturn(definitions);
        when(tools.execute("calculate","{\"expression\":\"218*0.15\"}",3L)).thenReturn("218*0.15 = 32.70");
        when(ai.stream(anyList(),eq(definitions))).thenReturn(Flux.just(
                mapper.readTree("{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"calculate\",\"arguments\":\"{\\\"expression\\\":\\\"218\"}}]}"),
                mapper.readTree("{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"*0.15\\\"}\"}}]}")));
        when(ai.stream(anyList(),isNull())).thenReturn(Flux.just(mapper.readTree("{\"content\":\"结果是32.7\"}")));
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertTrue(events.stream().anyMatch(event->"tool".equals(event.event())&&event.data().contains("true")));
        verify(tools).execute("calculate","{\"expression\":\"218*0.15\"}",3L);
        verify(messages).saveAimessage(7L,"结果是32.7","test-model");
        verify(ai,times(2)).stream(anyList(),any());
    }

    @Test void simultaneousMessagesInOneSessionWaitForThePreviousReply() throws Exception {
        PsychologicalSupportService service=service(true);
        Sinks.Many<JsonNode> first=Sinks.many().unicast().onBackpressureBuffer();
        CountDownLatch modelStarted=new CountDownLatch(1),secondQueued=new CountDownLatch(1);
        AtomicInteger rounds=new AtomicInteger();
        when(ai.stream(anyList(),any())).thenAnswer(invocation -> rounds.incrementAndGet()==1
                ?first.asFlux().doOnSubscribe(subscription->modelStarted.countDown())
                :Flux.just(mapper.readTree("{\"content\":\"第二个回复\"}")));
        CompletableFuture<List<ServerSentEvent<String>>> firstReply=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().toFuture();
        assertTrue(modelStarted.await(3,TimeUnit.SECONDS));
        CompletableFuture<List<ServerSentEvent<String>>> secondReply=service.streamPsychologicalChat("session_7","最近压力大",3L)
                .doOnNext(event->{if("start".equals(event.event()))secondQueued.countDown();}).collectList().toFuture();
        assertTrue(secondQueued.await(3,TimeUnit.SECONDS));
        assertEquals(1,rounds.get());
        verify(messages,never()).saveAimessage(anyLong(),anyString(),anyString());
        first.tryEmitNext(mapper.readTree("{\"content\":\"第一个回复\"}")).orThrow();
        first.tryEmitComplete().orThrow();
        assertFalse(firstReply.get(3,TimeUnit.SECONDS).stream().anyMatch(event->"error".equals(event.event())));
        assertFalse(secondReply.get(3,TimeUnit.SECONDS).stream().anyMatch(event->"error".equals(event.event())));
        var order=inOrder(messages);
        order.verify(messages).saveAimessage(7L,"第一个回复","test-model");
        order.verify(messages).saveAimessage(7L,"第二个回复","test-model");
        assertEquals(2,rounds.get());
    }

    @Test void cancellingAQueuedMessageDoesNotAllowTheNextMessageToOvertakeTheActiveOne() throws Exception {
        PsychologicalSupportService service=service(true);
        Sinks.Many<JsonNode> first=Sinks.many().unicast().onBackpressureBuffer();
        CountDownLatch modelStarted=new CountDownLatch(1),thirdQueued=new CountDownLatch(1);
        AtomicInteger rounds=new AtomicInteger();
        when(ai.stream(anyList(),any())).thenAnswer(invocation -> rounds.incrementAndGet()==1
                ?first.asFlux().doOnSubscribe(subscription->modelStarted.countDown())
                :Flux.just(mapper.readTree("{\"content\":\"第三个回复\"}")));
        CompletableFuture<List<ServerSentEvent<String>>> firstReply=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().toFuture();
        assertTrue(modelStarted.await(3,TimeUnit.SECONDS));
        List<ServerSentEvent<String>> cancelled=service.streamPsychologicalChat("session_7","最近压力大",3L).take(1).collectList().block(Duration.ofSeconds(3));
        assertNotNull(cancelled);
        assertEquals("start",cancelled.get(0).event());
        CompletableFuture<List<ServerSentEvent<String>>> thirdReply=service.streamPsychologicalChat("session_7","最近压力大",3L)
                .doOnNext(event->{if("start".equals(event.event()))thirdQueued.countDown();}).collectList().toFuture();
        assertTrue(thirdQueued.await(3,TimeUnit.SECONDS));
        assertEquals(1,rounds.get());
        first.tryEmitNext(mapper.readTree("{\"content\":\"第一个回复\"}")).orThrow();
        first.tryEmitComplete().orThrow();
        firstReply.get(3,TimeUnit.SECONDS);
        assertTrue(thirdReply.get(3,TimeUnit.SECONDS).stream().anyMatch(event->"done".equals(event.event())));
        var order=inOrder(messages);
        order.verify(messages).saveAimessage(7L,"第一个回复","test-model");
        order.verify(messages).saveAimessage(7L,"第三个回复","test-model");
        assertEquals(2,rounds.get());
    }

    @Test void idleTimeoutAfterVisibleContentPreservesTheIncompleteReply() throws Exception {
        assertVisibleContentIsPreserved(new TimeoutException("upstream idle timeout"));
    }

    @Test void upstreamFailureAfterVisibleContentPreservesTheIncompleteReply() throws Exception {
        assertVisibleContentIsPreserved(new IllegalStateException("upstream disconnected"));
    }

    private void assertVisibleContentIsPreserved(Throwable upstreamFailure) throws Exception {
        PsychologicalSupportService service=service(true);
        when(ai.stream(anyList(),any())).thenReturn(Flux.concat(Flux.just(mapper.readTree("{\"content\":\"我听到了你的难受\"}")),Flux.error(upstreamFailure)));
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertEquals("done",events.get(events.size()-1).event());
        assertTrue(events.stream().anyMatch(event->"message".equals(event.event())&&event.data().contains("本次回复可能不完整")));
        assertFalse(events.stream().anyMatch(event->"error".equals(event.event())));
        verify(messages).saveAimessage(7L,"我听到了你的难受\n\n（网络波动，本次回复可能不完整，您可以重新提问让我继续陪您聊）","test-model");
    }

    @Test void upstreamFailureBeforeAnyContentDoesNotSaveAnAssistantReply() {
        PsychologicalSupportService service=service(true);
        when(ai.stream(anyList(),any())).thenReturn(Flux.error(new IllegalStateException("upstream disconnected")));
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertTrue(events.stream().anyMatch(event->"error".equals(event.event())));
        verify(messages,never()).saveAimessage(anyLong(),anyString(),anyString());
    }

    @Test void gatewayFailureKeepsTheLegacyPublicErrorWithoutExposingInternalErrors() {
        PsychologicalSupportService service=service(true);
        when(ai.stream(anyList(),any())).thenReturn(Flux.error(new IllegalStateException("AI 服务请求失败: HTTP 503")),Flux.error(new IllegalStateException("private internal detail")));
        List<ServerSentEvent<String>> unavailable=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(unavailable);
        assertTrue(unavailable.stream().anyMatch(event->"error".equals(event.event())&&event.data().contains("AI 服务请求失败: HTTP 503")));
        List<ServerSentEvent<String>> internal=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(internal);
        assertTrue(internal.stream().anyMatch(event->"error".equals(event.event())&&event.data().contains("AI回复失败，请稍后重试")));
        assertFalse(internal.stream().anyMatch(event->event.data()!=null&&event.data().contains("private internal detail")));
        verify(messages,never()).saveAimessage(anyLong(),anyString(),anyString());
    }

    @Test void clientCancellationAfterARealModelFragmentDoesNotSaveThePartialReply() throws Exception {
        PsychologicalSupportService service=service(true);
        when(ai.stream(anyList(),any())).thenReturn(Flux.concat(Flux.just(mapper.readTree("{\"content\":\"我听到了你的难受\"}")),Flux.never()));
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L)
                .takeUntil(event->"message".equals(event.event())).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertTrue(events.stream().anyMatch(event->"message".equals(event.event())));
        verify(messages,after(120).never()).saveAimessage(anyLong(),anyString(),anyString());
    }

    @Test void cancellationBeforeTheWorkerStartsDoesNotLeaveTheConversationQueueBlocked() throws Exception {
        PsychologicalSupportService service=service(true);
        when(ai.stream(anyList(),any())).thenReturn(Flux.just(mapper.readTree("{\"content\":\"正常回复\"}")));
        service.streamPsychologicalChat("session_7","最近压力大",3L).subscribe(new BaseSubscriber<ServerSentEvent<String>>() {
            @Override protected void hookOnSubscribe(Subscription subscription) { cancel(); }
        });
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertEquals("done",events.get(events.size()-1).event());
        verify(ai).stream(anyList(),any());
        verify(messages).saveAimessage(7L,"正常回复","test-model");
    }

    @Test void cancellationDuringMemoryReadWaitsForPreparationAndDoesNotScheduleOldMemoryWrites() throws Exception {
        PsychologicalSupportService service=service(true);
        CountDownLatch reading=new CountDownLatch(1),secondReading=new CountDownLatch(1),secondQueued=new CountDownLatch(1);
        CompletableFuture<Void> releaseRead=new CompletableFuture<>();
        AtomicInteger reads=new AtomicInteger();
        when(memory.recall(3L)).thenAnswer(invocation -> {
            if(reads.incrementAndGet()==1){reading.countDown();releaseRead.join();}
            else secondReading.countDown();
            return new MemoryService.Recalled(List.of(),List.of(),List.of(),"","");
        });
        when(ai.stream(anyList(),any())).thenReturn(Flux.just(mapper.readTree("{\"content\":\"后续回复\"}")));
        var first=service.streamPsychologicalChat("session_7","最近压力大",3L).subscribe();
        assertTrue(reading.await(3,TimeUnit.SECONDS));
        first.dispose();
        CompletableFuture<List<ServerSentEvent<String>>> second=service.streamPsychologicalChat("session_7","最近压力大",3L)
                .doOnNext(event->{if("start".equals(event.event()))secondQueued.countDown();}).collectList().toFuture();
        try {
            assertTrue(secondQueued.await(3,TimeUnit.SECONDS));
            assertFalse(secondReading.await(150,TimeUnit.MILLISECONDS));
            verifyNoInteractions(crisis);
            verify(memory,never()).captureAsync(anyLong(),anyString(),anyString(),anyString(),anyLong());
        } finally { releaseRead.complete(null); }
        assertTrue(second.get(3,TimeUnit.SECONDS).stream().anyMatch(event->"done".equals(event.event())));
        verify(crisis).screenMessage(any());
        verify(memory).captureAsync(3L,"最近压力大","","conversation_7",0L);
        verify(messages).saveAimessage(7L,"后续回复","test-model");
        verify(ai).stream(anyList(),any());
    }

    @Test void erasedParentSessionCannotScheduleScreeningOrMemoryAfterTheMemoryRead() {
        PsychologicalSupportService service=service(true);
        when(jdbc.queryForList("SELECT user_id AS userId FROM consultation_session WHERE id=?",7L))
                .thenReturn(List.of(Map.of("userId",3L)),List.of());
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);
        assertTrue(events.stream().anyMatch(event->"error".equals(event.event())&&event.data().contains("404")));
        verifyNoInteractions(crisis);
        verify(memory,never()).captureAsync(anyLong(),anyString(),anyString(),anyString(),anyLong());
        verify(messages,never()).saveAimessage(anyLong(),anyString(),anyString());
    }

    @Test void successfulTurnsKeepTheOriginalWindowAndSummarizeOnlyNewOverflow() throws Exception {
        PsychologicalSupportService service=service(true);
        AtomicInteger ids=new AtomicInteger(20);
        when(messages.saveUserMessage(eq(7L),anyString(),isNull())).thenAnswer(invocation->ConsultationMessage.builder().id((long)ids.incrementAndGet()).sessionId(7L).senderType(1).content(invocation.getArgument(1)).build());
        List<List<Map<String,Object>>> requests=new ArrayList<>();
        when(ai.stream(anyList(),any())).thenAnswer(invocation->{requests.add(new ArrayList<>(invocation.getArgument(0)));return Flux.just(mapper.readTree("{\"content\":\"助手回复\"}"));});
        when(ai.complete(any(),any(),eq("test-model"),anyList(),eq(Duration.ofSeconds(20)),eq(Map.of("temperature",0)))).thenReturn("第一份摘要","新增摘要");
        for(int turn=0;turn<18;turn++){
            String message=turn==0?"最近压力大":"用户第"+turn+"轮";
            List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7",message,3L).collectList().block(Duration.ofSeconds(3));
            assertNotNull(events);assertEquals("done",events.get(events.size()-1).event());
        }
        verify(messages).recentMessages(7L,30);
        verify(ai,times(2)).complete(any(),any(),eq("test-model"),anyList(),eq(Duration.ofSeconds(20)),eq(Map.of("temperature",0)));
        List<Map<String,Object>> last=requests.get(requests.size()-1);
        assertEquals(30,last.stream().filter(row->List.of("user","assistant").contains(row.get("role"))).count()-1);
        assertTrue(last.stream().anyMatch(row->String.valueOf(row.get("content")).equals("（此前对话摘要：第一份摘要\n新增摘要）")));
        assertEquals("用户第17轮",last.get(last.size()-1).get("content"));
        assertTrue(last.stream().noneMatch(row->"最近压力大".equals(row.get("content"))));
    }

    @Test void summaryFailureFallsBackToTheWindowAndDoesNotRepeatTheSameOverflow() throws Exception {
        PsychologicalSupportService service=service(true);
        when(messages.recentMessages(7L,30)).thenReturn(java.util.stream.IntStream.range(0,31)
                .mapToObj(index->ConsultationMessage.builder().id((long)index+100).sessionId(7L).senderType(index%2+1).content("历史"+index).build()).toList());
        when(ai.complete(any(),any(),eq("test-model"),anyList(),any(),anyMap())).thenThrow(new IllegalStateException("summary unavailable"));
        when(ai.stream(anyList(),any())).thenReturn(Flux.just(mapper.readTree("{\"content\":\"继续回复\"}")));
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);assertEquals("done",events.get(events.size()-1).event());
        verify(messages).saveAimessage(7L,"继续回复","test-model");
    }

    @Test void toolIdentifiersAndNamesReplaceRepeatedHeadersWhileArgumentsAccumulate() throws Exception {
        PsychologicalSupportService service=service(true);
        List<Map<String,Object>> definitions=List.of(Map.of("type","function"));when(tools.definitions()).thenReturn(definitions);
        when(tools.execute("calculate","{\"expression\":\"1+2\"}",3L)).thenReturn("1+2 = 3");
        when(ai.stream(anyList(),eq(definitions))).thenReturn(Flux.just(
                mapper.readTree("{\"tool_calls\":[{\"index\":9,\"id\":\"call_a\",\"function\":{\"name\":\"calculate\",\"arguments\":\"{\\\"expression\\\":\"}}]}"),
                mapper.readTree("{\"tool_calls\":[{\"index\":9,\"id\":\"call_a\",\"function\":{\"name\":\"calculate\",\"arguments\":\"\\\"1+2\\\"}\"}}]}")));
        when(ai.stream(anyList(),isNull())).thenAnswer(invocation->{
            List<Map<String,Object>> request=invocation.getArgument(0);
            assertTrue(request.stream().anyMatch(row->"tool".equals(row.get("role"))&&"call_a".equals(row.get("tool_call_id"))));
            return Flux.just(mapper.readTree("{\"content\":\"结果是3\"}"));
        });
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);assertEquals("done",events.get(events.size()-1).event());
        verify(tools).execute("calculate","{\"expression\":\"1+2\"}",3L);
        verify(messages).saveAimessage(7L,"结果是3","test-model");
    }

    @Test void eachToolRoundHasTheOriginalIndependentResponseLimit() throws Exception {
        PsychologicalSupportService service=service(true);
        List<Map<String,Object>> definitions=List.of(Map.of("type","function"));when(tools.definitions()).thenReturn(definitions);
        when(tools.execute("calculate","{}",3L)).thenReturn("没有给出要计算的算式。");
        when(ai.stream(anyList(),eq(definitions))).thenReturn(Flux.just(
                mapper.readTree("{\"tool_calls\":[{\"index\":0,\"id\":\"a\",\"function\":{\"name\":\"calculate\",\"arguments\":\"{}\"}}]}"),
                mapper.valueToTree(Map.of("content","甲".repeat(12001)))));
        when(ai.stream(anyList(),isNull())).thenReturn(Flux.just(mapper.valueToTree(Map.of("content","乙".repeat(12001)))));
        List<ServerSentEvent<String>> events=service.streamPsychologicalChat("session_7","最近压力大",3L).collectList().block(Duration.ofSeconds(3));
        assertNotNull(events);assertEquals("done",events.get(events.size()-1).event());
        verify(messages).saveAimessage(7L,"甲".repeat(12000)+"乙".repeat(12000),"test-model");
    }

    @Test void memorySelectionKeepsCategoryDiversityAndSemanticMemoriesDoNotDecay() {
        Map<String,Object> concern=Map.of("category","concern","content","压力困扰");
        Map<String,Object> secondConcern=Map.of("category","concern","content","反复担忧");
        Map<String,Object> preference=Map.of("category","preference","content","喜欢散步");
        assertEquals(List.of(concern,preference),MemoryService.selectBeliefs(List.of(concern,secondConcern,preference),8));
        Map<String,Object> semantic=Map.of("track","semantic","score",0.8,"useCount",0,"mentionCount",1,"createdAt",LocalDateTime.now().minusYears(5));
        assertEquals(0.8,MemoryService.effectiveScore(semantic),0.0001);
    }

    @Test void datesAndArithmeticUseDeterministicParsers() {
        LocalDate today=LocalDate.of(2026,10,15);
        assertEquals(LocalDate.of(2026,10,1),MemoryService.resolveTimeHint("最近两周",today));
        assertEquals(LocalDate.of(2026,3,15),MemoryService.resolveTimeHint("3月15日",today));
        assertEquals(LocalDate.of(2026,10,1),MemoryService.resolveTimeHint("2026-10-01",today));
        assertEquals(0,new BigDecimal("32.70").compareTo(ChatTools.calculate("218*0.15")));
        assertEquals(0,new BigDecimal("124").compareTo(ChatTools.calculate("（120＋35）×0.8")));
        assertEquals(0,new BigDecimal("32.7").compareTo(ChatTools.calculate("218x0.15")));
        assertEquals(0,new BigDecimal("5").compareTo(ChatTools.calculate("10÷2")));
        assertEquals(0,new BigDecimal("1").compareTo(ChatTools.calculate("10％3")));
        assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("１０"));
        assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("1+2 3"));
        assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("Runtime.getRuntime()"));
        assertThrows(ArithmeticException.class,()->ChatTools.calculate("1/0"));
        assertEquals(3,EmotionService.analyzeByRules(List.of("我想结束生命")).get("riskLevel"));
    }

    @Test void demonstrationModeDoesNotQueueMemoryExtractionEvenWhenItsCredentialsAreConfigured() {
        AiGateway gateway=mock(AiGateway.class);
        when(gateway.enabled()).thenReturn(false);
        when(gateway.memoryEnabled()).thenReturn(true);
        when(gateway.memoryKey()).thenReturn("configured-memory-key");
        DistributedMemoryLock locks=mock(DistributedMemoryLock.class);
        TransactionTemplate transaction=mock(TransactionTemplate.class);
        MemoryService memories=new MemoryService(jdbc,gateway,transaction,new MockEnvironment(),locks);
        try {
            memories.captureAsync(3L,"我正在准备考研","","conversation_7");
            verify(locks,after(200).never()).withUserLock(anyLong(),any(Runnable.class));
            verifyNoInteractions(jdbc,transaction);
            verify(gateway,never()).complete(anyString(),anyString(),anyString(),anyList(),any());
        } finally { memories.close(); }
    }
}
