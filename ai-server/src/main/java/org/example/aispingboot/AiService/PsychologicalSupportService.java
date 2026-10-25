package org.example.aispingboot.AiService;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.example.aispingboot.DTO.command.ConsultationSessionCreateDTO;
import org.example.aispingboot.DTO.response.ConsultationMessageResponseDTO;
import org.example.aispingboot.entity.ConsultationMessage;
import org.example.aispingboot.entity.ConsultationSession;
import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.AiGateway;
import org.example.aispingboot.service.ChatTools;
import org.example.aispingboot.service.ConsultationMessageService;
import org.example.aispingboot.service.ConsultationSessionService;
import org.example.aispingboot.service.CrisisService;
import org.example.aispingboot.service.EmotionService;
import org.example.aispingboot.service.MemoryService;
import org.example.aispingboot.service.RagService;
import org.springframework.core.env.Environment;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.context.event.EventListener;
import org.example.aispingboot.event.UserSessionsErased;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.publisher.SignalType;
import reactor.core.publisher.Sinks;
import reactor.core.scheduler.Schedulers;

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class PsychologicalSupportService {
    private static final int MAX_RESPONSE = 12000;
    private final ConsultationSessionService sessions;
    private final ConsultationMessageService messages;
    private final JdbcTemplate jdbc;
    private final AiGateway ai;
    private final ObjectMapper mapper;
    private final MemoryService memory;
    private final ChatTools tools;
    private final CrisisService crisis;
    private final RagService rag;
    private final EmotionService emotion;
    private final Environment environment;
    private final ConcurrentHashMap<Long, Turn> active = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Long, Mono<Void>> conversationTails = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Long, java.util.Set<Turn>> pendingTurns = new ConcurrentHashMap<>();
    private final Map<Long,List<ConsultationMessage>> histories=java.util.Collections.synchronizedMap(new LinkedHashMap<>());
    private final Map<Long, Summary> summaries = java.util.Collections.synchronizedMap(new LinkedHashMap<>());

    public PsychologicalSupportService(ConsultationSessionService sessions, ConsultationMessageService messages,
            JdbcTemplate jdbc, AiGateway ai, ObjectMapper mapper, MemoryService memory, ChatTools tools,
            CrisisService crisis, RagService rag, EmotionService emotion, Environment environment) {
        this.sessions=sessions;this.messages=messages;this.jdbc=jdbc;this.ai=ai;this.mapper=mapper;
        this.memory=memory;this.tools=tools;this.crisis=crisis;this.rag=rag;this.emotion=emotion;this.environment=environment;
    }

    @Transactional
    public StructOutPut.StreamChatSession startSession(Long userId, ConsultationSessionCreateDTO input) {
        ConsultationSession session = sessions.createSession(userId, input);
        messages.saveUserMessage(session.getId(), input.getInitialMessage(), null);
        long now = System.currentTimeMillis();
        return new StructOutPut.StreamChatSession("session_"+session.getId(),userId,input.getInitialMessage(),now,now+86400000L,1,"ACTIVE");
    }

    /** Identity is captured by the controller before entering a reactive worker thread. */
    public Flux<ServerSentEvent<String>> streamPsychologicalChat(String rawSessionId, String rawMessage, long userId) {
        return Flux.defer(() -> {
            Long sessionId = extractSessionId(rawSessionId);
            if (sessionId == null) return errors(new BusinessException("6000","会话ID格式错误"));
            String message = rawMessage == null ? "" : rawMessage.trim();
            if(message.isBlank())return errors(new BusinessException("400","消息不能为空"));
            if(message.length()>2000)return errors(new BusinessException("400","消息不能超过2000字"));
            Turn turn = new Turn(sessionId,userId,ai.enabled());
            turn.memoryGeneration=memory.currentGeneration(userId);
            QueueSlot slot = enqueue(turn);
            Flux<ServerSentEvent<String>> generation = slot.previous.publishOn(Schedulers.boundedElastic())
                    .thenMany(Flux.defer(() -> {
                        synchronized(turn){
                            if(turn.cancelled)return Flux.empty();
                            turn.preparing=true;
                        }
                        try{
                            active.put(sessionId,turn);
                            return prepareAndGenerate(turn,message);
                        }finally{
                            synchronized(turn){turn.preparing=false;}
                            finishTurn(turn,slot);
                        }
                    }));
            return Flux.concat(Flux.just(event("start",Map.of("type","start","requestId",turn.requestId,"sessionId",sessionId,"aiEnabled",turn.real,"model",turn.real?ai.model():"mock"))),generation)
                    .takeUntilOther(turn.cancellation.asMono())
                    .onErrorResume(error -> {turn.state="error";turn.detail=error.getMessage();return errors(error);})
                    .subscribeOn(Schedulers.boundedElastic())
                    .doOnCancel(() -> turn.cancelled=true)
                    .doFinally(signal -> {
                        if (signal==SignalType.CANCEL || turn.cancelled) turn.state="aborted";
                        synchronized(turn){turn.terminated=true;}
                        finishTurn(turn,slot);
                    });
        });
    }

    private void finishTurn(Turn turn,QueueSlot slot) {
        synchronized(turn){
            if(!turn.terminated||turn.preparing||turn.released)return;
            turn.released=true;
            if(turn.cancelled)turn.state="aborted";
        }
        active.remove(turn.sessionId,turn);
        release(turn,slot);
        Schedulers.boundedElastic().schedule(() -> recordTrace(turn));
    }

    private QueueSlot enqueue(Turn turn) {
        Sinks.One<Void> completion = Sinks.one();
        Mono<Void> tail = completion.asMono();
        java.util.concurrent.atomic.AtomicReference<Mono<Void>> predecessor = new java.util.concurrent.atomic.AtomicReference<>();
        conversationTails.compute(turn.sessionId, (id, previous) -> {
            predecessor.set(previous == null ? Mono.empty() : previous);
            return tail;
        });
        pendingTurns.compute(turn.sessionId, (id, waiting) -> {
            if (waiting == null) waiting = ConcurrentHashMap.newKeySet();
            waiting.add(turn);
            return waiting;
        });
        return new QueueSlot(predecessor.get(),completion,tail);
    }

    private void release(Turn turn, QueueSlot slot) {
        pendingTurns.computeIfPresent(turn.sessionId, (id, waiting) -> {
            waiting.remove(turn);
            return waiting.isEmpty() ? null : waiting;
        });
        // A cancelled waiter keeps its place until its predecessor finishes; later turns cannot overtake it.
        slot.previous.then(Mono.fromRunnable(() -> {
            slot.completion.tryEmitEmpty();
            conversationTails.remove(turn.sessionId,slot.tail);
        })).subscribe();
    }

    private Flux<ServerSentEvent<String>> prepareAndGenerate(Turn turn,String message) {
        // Auditing another user's records does not grant permission to speak as that user.
        List<Map<String,Object>> ownership=jdbc.queryForList("SELECT user_id AS userId FROM consultation_session WHERE id=?",turn.sessionId);
        if(ownership.isEmpty())throw new BusinessException("404","会话不存在");
        if(((Number)ownership.get(0).get("userId")).longValue()!=turn.userId)throw new BusinessException("403","只能在自己的会话中发送消息");
        if(turn.cancelled)return Flux.empty();
        ConsultationMessageResponseDTO last=messages.getLastMessageBySessionId(turn.sessionId);
        boolean initial=messages.getMessageCountBySessionId(turn.sessionId)==1&&last!=null&&Integer.valueOf(1).equals(last.getSenderType())&&message.equals(last.getContent());
        if(turn.cancelled)return Flux.empty();
        if(initial)turn.messageId=last.getId();
        else turn.messageId=messages.saveUserMessage(turn.sessionId,message,null).getId();
        List<ConsultationMessage> restored=restoreHistory(turn,message);
        List<Map<String,Object>> history=restored.stream().skip(Math.max(0,restored.size()-30)).map(row->chatMessage(Integer.valueOf(1).equals(row.getSenderType())?"user":"assistant",row.getContent())).toList();
        String recent=history.stream().skip(Math.max(0,history.size()-4)).map(row->("user".equals(row.get("role"))?"用户：":"助手：")+row.get("content")).reduce((a,b)->a+"\n"+b).orElse("");
        if(turn.cancelled)return Flux.empty();
        MemoryService.Recalled recalled=memory.recall(turn.userId);
        if(turn.cancelled)return Flux.empty();
        List<Map<String,Object>> source=jdbc.queryForList("SELECT user_id AS userId FROM consultation_session WHERE id=?",turn.sessionId);
        if(source.isEmpty()||((Number)source.get(0).get("userId")).longValue()!=turn.userId)throw new BusinessException("404","会话不存在");
        if(turn.cancelled)return Flux.empty();
        crisis.screenMessage(new CrisisService.CrisisScreenInput(turn.userId,turn.sessionId,turn.messageId,message,recent,null));
        turn.risk="async";
        if(turn.cancelled)return Flux.empty();
        memory.captureAsync(turn.userId,message,recent,"conversation_"+turn.sessionId,turn.memoryGeneration);
        List<ServerSentEvent<String>> before=new ArrayList<>();
        before.add(stage("screening"));before.add(event("risk",Map.of("type","risk","status","async")));
        Flux<ServerSentEvent<String>> content;
        if(!turn.real){
            turn.state="mock";
            before.add(event("rag",Map.of("type","rag","status","disabled","chunks",0,"scores",List.of())));
            before.add(stage("generating"));
            String reply=mockReply(message);
            List<String> fragments=new ArrayList<>();
            for(int offset=0;offset<reply.length();offset+=3)fragments.add(reply.substring(offset,Math.min(reply.length(),offset+3)));
            content=Flux.fromIterable(fragments).map(fragment->fragment(turn,fragment));
        }else{
            content=Flux.defer(()->{
                List<Map<String,Object>> prompt=new ArrayList<>();
                prompt.add(chatMessage("system",PromptManage.PSYCHOLOGICAL_SUPPORT_SYSTEM_PROMPT));
                String summary=summarize(turn,restored);
                if(!summary.isBlank())prompt.add(chatMessage("system","（此前对话摘要："+summary+"）"));
                if(!recalled.context().isBlank())prompt.add(chatMessage("system",recalled.context()));
                boolean useRag=environment.getProperty("RAG_ENABLED",Boolean.class,true);
                Flux<ServerSentEvent<String>> retrieval=useRag?Flux.concat(Flux.just(stage("retrieving")),Flux.defer(()->{
                    String context=rag.buildContext(message,history,recalled.beliefSummary());
                    int count=(int)java.util.regex.Pattern.compile("(?m)^【资料\\d+｜").matcher(context).results().count();
                    turn.rag=count==0?"miss":"hit:"+count;
                    if(!context.isBlank())prompt.add(chatMessage("system",context));
                    return Flux.just(event("rag",Map.of("type","rag","status",turn.rag,"chunks",count,"scores",List.of())));
                })):Flux.just(event("rag",Map.of("type","rag","status","disabled","chunks",0,"scores",List.of())));
                return retrieval.concatWith(Flux.defer(()->{
                    prompt.addAll(history);prompt.add(chatMessage("user",message));
                    Round first=new Round();
                    return Flux.concat(Flux.just(stage("generating")),round(turn,prompt,tools.definitions(),first))
                            .concatWith(Flux.defer(()->{
                                if(first.calls.isEmpty())return Flux.empty();
                                Map<String,Object> assistant=chatMessage("assistant",first.content.toString());
                                assistant.put("tool_calls",first.calls.values().stream().map(call->Map.of("id",call.id.toString(),"type","function","function",Map.of("name",call.name.toString(),"arguments",call.arguments.toString()))).toList());
                                prompt.add(assistant);
                                return Flux.concat(Flux.just(stage("tools")),Flux.defer(()->{
                                    List<ServerSentEvent<String>> events=new ArrayList<>();int ok=0,bad=0;
                                    for(ToolCall call:first.calls.values()){
                                        String output=tools.execute(call.name.toString(),call.arguments.toString(),turn.userId);
                                        boolean success=!output.trim().matches("(?s)^(没有名为「|调用「.*」(失败|时出错)).*" );if(success)ok++;else bad++;
                                        events.add(event("tool",Map.of("type","tool","name",call.name.toString(),"ok",success)));
                                        Map<String,Object> result=chatMessage("tool",output);result.put("tool_call_id",call.id.toString());prompt.add(result);
                                    }
                                    turn.tool="success:"+ok+(bad>0?"/failed:"+bad:"");
                                    events.add(stage("generating"));
                                    return Flux.fromIterable(events).concatWith(round(turn,prompt,null,new Round()));
                                }));
                            }));
                }));
            });
        }
        content=content.onErrorResume(error -> {
            if(!turn.real||turn.reply.isEmpty()||turn.cancelled)return Flux.error(error);
            turn.state="error";
            turn.detail=error.getMessage();
            return Flux.just(fragment(turn,"\n\n（网络波动，本次回复可能不完整，您可以重新提问让我继续陪您聊）"));
        });
        return Flux.fromIterable(before).concatWith(content.concatMap(frame->"message".equals(frame.event())?Flux.concat(Flux.just(frame),Mono.delay(Duration.ofMillis(50)).thenMany(Flux.empty())):Flux.just(frame))).publishOn(Schedulers.boundedElastic())
                .concatWith(Mono.fromCallable(()->{
                    if(turn.cancelled)throw new IllegalStateException("对话已取消");
                    if(turn.reply.isEmpty())throw new IllegalStateException("AI服务返回空回复，请重试");
                    messages.saveAimessage(turn.sessionId,turn.reply.toString(),turn.real?ai.model():"mock");
                    appendHistory(turn,message);
                    turn.finished=true;
                    Schedulers.boundedElastic().schedule(()->updateEmotion(turn.sessionId,turn.messageId));
                    Map<String,Object> done=new LinkedHashMap<>();done.put("requestId",turn.requestId);done.put("firstTokenMs",turn.firstTokenMs);done.put("totalMs",System.currentTimeMillis()-turn.started);
                    return event("done",done);
                }));
    }

    private Flux<ServerSentEvent<String>> round(Turn turn,List<Map<String,Object>> prompt,List<Map<String,Object>> definitions,Round round){
        return ai.stream(prompt,definitions).publishOn(Schedulers.boundedElastic()).<ServerSentEvent<String>>handle((delta,sink)->{
            String text=delta.path("content").asText("");
            if(!text.isEmpty()&&round.content.length()<MAX_RESPONSE){String output=text.substring(0,Math.min(text.length(),MAX_RESPONSE-round.content.length()));round.content.append(output);sink.next(fragment(turn,output));}
            if(round.content.length()>=MAX_RESPONSE){sink.complete();return;}
            for(JsonNode piece:delta.path("tool_calls")){
                int index=piece.path("index").asInt(0);
                ToolCall call=round.calls.computeIfAbsent(index,ignored->new ToolCall());
                if(piece.path("id").isTextual()&&!piece.path("id").asText().isEmpty()){call.id.setLength(0);call.id.append(piece.path("id").asText());}
                JsonNode function=piece.path("function");
                if(function.path("name").isTextual()&&!function.path("name").asText().isEmpty()){call.name.setLength(0);call.name.append(function.path("name").asText());}
                if(function.path("arguments").isTextual())call.arguments.append(function.path("arguments").asText());
            }
        });
    }

    private List<ConsultationMessage> restoreHistory(Turn turn,String currentMessage) {
        long sessionId=turn.sessionId;
        synchronized(histories){
            if(turn.cancelled)return List.of();
            List<ConsultationMessage> cached=histories.remove(sessionId);
            if(cached!=null){histories.put(sessionId,cached);return new ArrayList<>(cached);}
        }
        List<ConsultationMessage> restored=new ArrayList<>(messages.recentMessages(sessionId,30));
        if(!restored.isEmpty()){ConsultationMessage newest=restored.get(restored.size()-1);if(Integer.valueOf(1).equals(newest.getSenderType())&&currentMessage.equals(newest.getContent()))restored.remove(restored.size()-1);}
        synchronized(histories){if(!turn.cancelled){histories.put(sessionId,new ArrayList<>(restored));trimHistories();}}
        return restored;
    }

    private void appendHistory(Turn turn,String message) {
        if(turn.cancelled)return;
        synchronized(histories){
            if(turn.cancelled)return;
            // 缓存条目被 trimHistories 挤掉时不要从空列表重建：
            // 那会让这个会话之后只带 2 条上下文（下一轮 restoreHistory 会信任这份残缺缓存）。
            // 留空即可，下一轮会从数据库按 30 条窗口完整重建。
            if(!histories.containsKey(turn.sessionId))return;
            List<ConsultationMessage> history=new ArrayList<>(histories.get(turn.sessionId));
            history.add(ConsultationMessage.builder().id(turn.messageId).sessionId(turn.sessionId).senderType(1).content(message).build());
            history.add(ConsultationMessage.builder().sessionId(turn.sessionId).senderType(2).content(turn.reply.toString()).build());
            histories.remove(turn.sessionId);histories.put(turn.sessionId,new ArrayList<>(history.subList(Math.max(0,history.size()-200),history.size())));trimHistories();
        }
    }

    private void trimHistories(){while(histories.size()>200){Long oldest=histories.keySet().iterator().next();histories.remove(oldest);summaries.remove(oldest);}}

    private String summarize(Turn turn,List<ConsultationMessage> restored){
        long sessionId=turn.sessionId;
        Summary previous=summaries.get(sessionId);
        int count=Math.max(0,restored.size()-30);if(count==0)return previous==null?"":previous.text;
        int through=previous==null?0:previous.through;
        if(through>=count)return previous==null?"":previous.text;
        List<ConsultationMessage> additional=restored.subList(through,count);
        String addition="";
        try{
            String transcript=additional.stream().map(row->(Integer.valueOf(1).equals(row.getSenderType())?"用户：":"助手：")+row.getContent()).reduce((a,b)->a+"\n"+b).orElse("");
            addition=ai.complete(ai.baseUrl(),ai.apiKey(),ai.model(),List.of(chatMessage("system","把这段对话压缩成几句话的摘要。保留：人物关系、说过的重要事实、当前情绪状态、未解决的问题。只陈述事实，不要评价、不要建议。"),chatMessage("user",transcript)),Duration.ofSeconds(20),Map.of("temperature",0)).trim();
        }catch(RuntimeException ignored){}
        if(turn.cancelled||active.get(sessionId)!=turn)return "";
        String text=previous==null?addition:addition.isEmpty()?previous.text:previous.text.isEmpty()?addition:previous.text+"\n"+addition;
        text=text.substring(0,Math.min(800,text.length()));
        synchronized(summaries){if(turn.cancelled)return "";summaries.put(sessionId,new Summary(count,text));}
        return text;
    }

    private void updateEmotion(long sessionId,Long throughMessageId){
        try{List<String> userMessages=jdbc.queryForList("SELECT content FROM consultation_message WHERE session_id=? AND sender_type=1 AND id<=? ORDER BY created_at DESC,id DESC LIMIT 10",String.class,sessionId,throughMessageId);java.util.Collections.reverse(userMessages);
            jdbc.update("UPDATE consultation_session SET last_emotion_analysis=?,last_emotion_updated_at=NOW() WHERE id=? AND NOT EXISTS(SELECT 1 FROM consultation_message WHERE session_id=? AND sender_type=1 AND id>?)",json(emotion.analyze(userMessages)),sessionId,sessionId,throughMessageId);
        }catch(RuntimeException ignored){ }
    }

    public void cancelSession(long sessionId){
        java.util.Set<Turn> waiting=pendingTurns.get(sessionId);
        if(waiting!=null)for(Turn turn:List.copyOf(waiting)){turn.cancelled=true;turn.cancellation.tryEmitEmpty();}
        summaries.remove(sessionId);
        histories.remove(sessionId);
    }

    @EventListener
    public void onSessionsErased(UserSessionsErased event) {
        pendingTurns.values().stream().flatMap(java.util.Collection::stream).filter(turn -> turn.userId == event.userId()).map(turn -> turn.sessionId).distinct().toList().forEach(this::cancelSession);
        event.sessionIds().forEach(id->{summaries.remove(id);histories.remove(id);});
    }

    public Long extractSessionId(String sessionId){
        if(sessionId==null||!sessionId.matches("session_[1-9][0-9]*"))return null;
        try{return Long.valueOf(sessionId.substring(8));}catch(NumberFormatException ignored){return null;}
    }

    private ServerSentEvent<String> fragment(Turn turn,String fragment){if(turn.firstTokenMs==null)turn.firstTokenMs=System.currentTimeMillis()-turn.started;turn.reply.append(fragment);return event("message",Result.ok(Map.of("content",fragment,"type","normal")));}
    private ServerSentEvent<String> stage(String name){return event("stage",Map.of("type","stage","stage",name));}
    private Flux<ServerSentEvent<String>> errors(Throwable error){
        String code=error instanceof BusinessException business?business.getCode():"-1";
        String detail=error.getMessage();
        boolean gatewayError="AI 服务连接超时".equals(detail)||"AI 服务响应中断，请重试".equals(detail)
                ||detail!=null&&detail.matches("AI 服务请求失败: HTTP [0-9]{3}");
        String message=error instanceof BusinessException||gatewayError?detail:"AI回复失败，请稍后重试";
        return Flux.just(event("error",Map.of("type","error","code",code,"message",message)),event("message",Result.error(code,message,null)),event("done",Map.of()));
    }
    private ServerSentEvent<String> event(String name,Object data){return ServerSentEvent.<String>builder().event(name).data(json(data)).build();}
    private String json(Object data){try{return mapper.writeValueAsString(data);}catch(JsonProcessingException exception){throw new IllegalStateException(exception);}}
    private static Map<String,Object> chatMessage(String role,String content){Map<String,Object> message=new LinkedHashMap<>();message.put("role",role);message.put("content",content);return message;}

    private void recordTrace(Turn turn){
        try{jdbc.update("INSERT INTO chat_trace(request_id,user_id,session_id,message_id,current_state,first_token_ms,total_ms,risk_screen_status,rag_status,tool_status,detail) SELECT ?,s.user_id,s.id,?,?,?,?,?,?,?,? FROM consultation_session s INNER JOIN `user` u ON u.id=s.user_id WHERE s.id=? AND s.user_id=?",turn.requestId,turn.messageId,turn.state,turn.firstTokenMs,System.currentTimeMillis()-turn.started,turn.risk,turn.rag,turn.tool,turn.detail==null?null:turn.detail.substring(0,Math.min(500,turn.detail.length())),turn.sessionId,turn.userId);}catch(RuntimeException ignored){ }
    }

    private String mockReply(String message){
        Map<String,Object> analysis=EmotionService.analyzeByRules(List.of(message));
        if(((Number)analysis.get("riskLevel")).intValue()>=3)return "听起来你现在非常难受。谢谢你告诉我这些，你此刻的安全最重要。请先去有人陪伴的安全地方，联系一位你信任的人，让他现在陪着你。如果你已经受伤、服药或有立即伤害自己的危险，请立刻拨打120或110；也可以拨打心理援助热线12356。你愿意告诉我，你现在是一个人吗？";
        return "我听到你的分享了，谢谢你愿意把这些告诉我。🌱 每个人都会有情绪低落的时候，这并不代表你不够好。我们可以先试着做几次深呼吸，把注意力放回当下。如果你愿意的话，可以和我说说最近发生了什么，或者是什么让你有这样的感受？我会一直在这里陪着你。（当前为演示模式，配置 AI_API_KEY 并设置 AI_ENABLED=true 后可接入真实大模型）";
    }

    private record Summary(int through,String text){}
    private record QueueSlot(Mono<Void> previous,Sinks.One<Void> completion,Mono<Void> tail){}
    private static final class ToolCall{final StringBuilder id=new StringBuilder(),name=new StringBuilder(),arguments=new StringBuilder();}
    private static final class Round{final TreeMap<Integer,ToolCall> calls=new TreeMap<>();final StringBuilder content=new StringBuilder();}
    private static final class Turn{
        final long sessionId,userId,started=System.currentTimeMillis();final boolean real;
        final String requestId=UUID.randomUUID().toString().replace("-","").substring(0,12);
        final StringBuilder reply=new StringBuilder();final Sinks.One<Void> cancellation=Sinks.one();
        long memoryGeneration;Long messageId,firstTokenMs;String state="completed",risk="skipped",rag="disabled",tool="none",detail;
        volatile boolean cancelled,finished;
        boolean preparing,terminated,released;
        Turn(long sessionId,long userId,boolean real){this.sessionId=sessionId;this.userId=userId;this.real=real;}
    }
}
