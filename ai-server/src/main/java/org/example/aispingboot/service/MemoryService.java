package org.example.aispingboot.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.example.aispingboot.exception.BusinessException;
import org.springframework.scheduling.annotation.Scheduled;
import reactor.core.scheduler.Scheduler;
import reactor.core.scheduler.Schedulers;

import jakarta.annotation.PreDestroy;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** User scoped episodic events and evolving semantic memories. */
@Service
public class MemoryService {
    private static final Logger log = LoggerFactory.getLogger(MemoryService.class);
    private static final Set<String> CATEGORIES = Set.of("fact", "relationship", "goal", "concern", "preference");
    private static final int MAX_BELIEFS = 80;
    private static final String SELECT = "SELECT id,user_id AS userId,track,content,assertion,category,occurred_at AS occurredAt,occurred_hint AS occurredHint,score,mention_count AS mentionCount,superseded_by AS supersededBy,superseded_at AS supersededAt,source_ids AS sourceIds,created_at AS createdAt,updated_at AS updatedAt,last_used_at AS lastUsedAt,use_count AS useCount,archived_at AS archivedAt FROM user_memory";
    private final JdbcTemplate jdbc;
    private final AiGateway ai;
    private final TransactionTemplate transaction;
    private final Environment environment;
    private final Scheduler background = Schedulers.newBoundedElastic(4, 300, "memory-worker");
    private final ConcurrentHashMap<Long, CompletableFuture<Void>> userQueues = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Long, AtomicLong> generations = new ConcurrentHashMap<>();
    private final DistributedMemoryLock distributed;

    public MemoryService(JdbcTemplate jdbc, AiGateway ai, TransactionTemplate transaction, Environment environment, DistributedMemoryLock distributed) {
        this.jdbc = jdbc;
        this.ai = ai;
        this.transaction = transaction;
        this.environment = environment;
        this.distributed = distributed;
    }

    public record Recalled(List<Map<String, Object>> beliefs, List<Map<String, Object>> events,
                           List<Map<String, Object>> changes, String context, String beliefSummary) {}

    public Recalled recall(long userId) { return ai.memoryEnabled()?recallSnapshot(userId):empty(); }

    private Recalled recallSnapshot(long userId) {
        try {
            List<Map<String, Object>> beliefs = jdbc.queryForList(SELECT + " WHERE user_id=? AND track='semantic' AND superseded_by IS NULL AND archived_at IS NULL ORDER BY score DESC,mention_count DESC,id DESC LIMIT " + MAX_BELIEFS, userId);
            beliefs.sort(Comparator.<Map<String,Object>>comparingDouble(MemoryService::effectiveScore).reversed());
            beliefs = selectBeliefs(beliefs, 400);
            List<Map<String, Object>> events = selectBudget(jdbc.queryForList(SELECT + " WHERE user_id=? AND track='episodic' AND archived_at IS NULL ORDER BY COALESCE(occurred_at,created_at) DESC,id DESC LIMIT 18", userId), 240, 6);
            List<Map<String, Object>> changes = new ArrayList<>();
            if (!beliefs.isEmpty()) {
                // 一次 IN 查询取回全部"上一版"记忆，别逐条查：这里直接叠加在每轮对话的首字延迟上
                List<Object> beliefIds = beliefs.stream().map(row -> row.get("id")).toList();
                Map<Object, Map<String, Object>> latestBySuperseded = new java.util.HashMap<>();
                for (int start = 0; start < beliefIds.size(); start += 100) {
                    List<Object> batch = beliefIds.subList(start, Math.min(start + 100, beliefIds.size()));
                    String placeholders = String.join(",", java.util.Collections.nCopies(batch.size(), "?"));
                    List<Object> args = new ArrayList<>();
                    args.add(userId);
                    args.addAll(batch);
                    for (Map<String, Object> previous : jdbc.queryForList(SELECT + " WHERE user_id=? AND superseded_by IN (" + placeholders + ") ORDER BY id DESC", args.toArray())) {
                        latestBySuperseded.putIfAbsent(previous.get("supersededBy"), previous);
                    }
                }
                for (Map<String, Object> current : beliefs) {
                    Map<String, Object> previous = latestBySuperseded.get(current.get("id"));
                    if (previous != null && java.util.Objects.equals(previous.get("category"), current.get("category")))
                        changes.add(Map.of("current", current, "previous", previous));
                }
            }
            List<Map<String, Object>> selected = new ArrayList<>(beliefs);
            selected.addAll(events);
            for (int start = 0; start < selected.size(); start += 500) {
                List<Object> batch = selected.subList(start, Math.min(start + 500, selected.size())).stream().map(row -> row.get("id")).toList();
                String placeholders = String.join(",", java.util.Collections.nCopies(batch.size(), "?"));
                List<Object> args = new ArrayList<>();
                args.add(userId);
                args.addAll(batch);
                try { jdbc.update("UPDATE user_memory SET last_used_at=NOW(),use_count=use_count+1 WHERE user_id=? AND id IN (" + placeholders + ")", args.toArray()); }
                catch (RuntimeException failure) { log.warn("记录记忆使用时间失败: {}", failure.getMessage()); }
            }
            String summary = beliefs.stream().map(row->("perception".equals(row.get("assertion"))?"用户的主观感受：":"")+row.get("content")).reduce((a, b) -> a + "；" + b).orElse("");
            if (summary.length() > 200) summary = summary.substring(0, 200);
            return new Recalled(beliefs, events, changes, format(beliefs, events, changes), summary);
        } catch (RuntimeException exception) {
            log.warn("读取长期记忆失败，本轮跳过: {}", exception.getMessage());
            return empty();
        }
    }

    public String recallForTool(long userId,String category) {
        Recalled recalled=recallSnapshot(userId);
        if(recalled.beliefs.isEmpty()&&recalled.events.isEmpty())return "目前没有关于这位用户的任何记录。";
        category=category==null?"":category.trim();
        if(!category.isEmpty()&&!CATEGORIES.contains(category))return "没有「"+category+"」这个分类。可用分类：fact、relationship、goal、concern、preference";
        final String filter=category;
        List<Map<String,Object>> beliefs=recalled.beliefs.stream().filter(row->filter.isEmpty()||filter.equals(row.get("category"))).toList();
        List<Map<String,Object>> events=recalled.events.stream().filter(row->filter.isEmpty()||filter.equals(row.get("category"))).toList();
        List<Map<String,Object>> changes=recalled.changes.stream().filter(change->filter.isEmpty()||filter.equals(((Map<?,?>)change.get("current")).get("category"))).toList();
        String text=formatForTool(beliefs,events,changes);
        return !text.isEmpty()?text:filter.isEmpty()?"目前没有关于这位用户的任何记录。":"「"+categoryLabel(filter)+"」这一类下没有查到记录。";
    }

    static String formatForTool(List<Map<String,Object>> beliefs,List<Map<String,Object>> events,List<Map<String,Object>> changes) {
        List<String> sections=new ArrayList<>();
        if(!beliefs.isEmpty())sections.add("【长期了解】\n"+beliefs.stream().map(row->"- "+row.get("content")+("perception".equals(row.get("assertion"))?"（这是用户的主观感受）":"")).reduce((a,b)->a+"\n"+b).orElse(""));
        if(!changes.isEmpty())sections.add("【出现过的变化】\n"+changes.stream().map(change->"- "+((Map<?,?>)change.get("current")).get("content")+"\n  （此前是："+((Map<?,?>)change.get("previous")).get("content")+"）").reduce((a,b)->a+"\n"+b).orElse(""));
        if(!events.isEmpty())sections.add("【最近提到的事】\n"+events.stream().map(row->"- ["+dateLabel(row)+"] "+row.get("content")).reduce((a,b)->a+"\n"+b).orElse(""));
        return String.join("\n\n",sections);
    }

    public long currentGeneration(long userId) { return generations.computeIfAbsent(userId,ignored->new AtomicLong()).get(); }

    public void captureAsync(long userId,String message,String recentContext,String conversationId) {
        captureAsync(userId,message,recentContext,conversationId,currentGeneration(userId));
    }

    public void captureAsync(long userId, String message, String recentContext, String conversationId,long generation) {
        if (!ai.enabled() || !ai.memoryEnabled() || ai.memoryKey().isBlank() || currentGeneration(userId)!=generation) return;
        enqueue(userId, () -> {
            try {
                    if (generations.get(userId).get() != generation) return;
                    withUserLock(userId, () -> {
                        if (generations.get(userId).get() != generation) return;
                        Integer active = jdbc.queryForObject("SELECT COUNT(*) FROM `user` WHERE id=? AND status=1", Integer.class, userId);
                        if (active == null || active == 0) return;
                        // Do not recreate memories after the source conversation has been erased.
                        long sessionId;
                        try { sessionId = Long.parseLong(conversationId.replace("conversation_", "")); }
                        catch (NumberFormatException ignored) { return; }
                        Integer source = jdbc.queryForObject("SELECT COUNT(*) FROM consultation_session WHERE id=? AND user_id=?", Integer.class, sessionId, userId);
                        if (source == null || source == 0) return;
                        captureAndConsolidate(userId, message, recentContext, conversationId);
                    });
            } catch (RuntimeException exception) {
                log.warn("长期记忆写入失败，本轮跳过: {}", exception.getMessage());
            }
        });
    }

    CompletableFuture<Void> enqueue(long userId,Runnable action) { return enqueue(userId,action,60_000); }

    CompletableFuture<Void> enqueue(long userId,Runnable action,long waitMillis) {
        CompletableFuture<Void> next=userQueues.compute(userId,(id,previous)->
                (previous==null?CompletableFuture.<Void>completedFuture(null):previous)
                        .handle((ignored,error)->(Void)null).completeOnTimeout(null,waitMillis,java.util.concurrent.TimeUnit.MILLISECONDS)
                        .thenRunAsync(action,task->background.schedule(task)));
        return next.whenComplete((ignored,error)->userQueues.remove(userId,next));
    }

    int pendingWriteUsers() { return userQueues.size(); }

    /** Invalidates queued extraction before a user's deletion request is processed. */
    public void invalidatePending(long userId) {
        generations.computeIfAbsent(userId, ignored -> new AtomicLong()).incrementAndGet();
    }

    /** The same lock can protect privacy erasure from an already running extraction task. */
    public void withUserLock(long userId, Runnable action) {
        distributed.withUserLock(userId, () -> transaction.executeWithoutResult(status -> {
            String lock = "user_memory_" + userId;
            Integer acquired = jdbc.queryForObject("SELECT GET_LOCK(?,5)", Integer.class, lock);
            if (!Integer.valueOf(1).equals(acquired)) throw new BusinessException("409", "记忆正在处理中，请稍后重试");
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void beforeCommit(boolean readOnly) { distributed.assertHeld(); }
                @Override public void afterCompletion(int completionStatus) {
                    jdbc.queryForObject("SELECT RELEASE_LOCK(?)", Integer.class, lock);
                }
            });
            action.run();
        }));
    }

    void captureAndConsolidate(long userId, String message, String recentContext, String conversationId) {
        String userContent=recentContext==null||recentContext.isBlank()?"用户说的一句话："+message:"最近几轮对话：\n"+recentContext+"\n\n用户最新说的一句："+message;
        String raw=memoryComplete(MemoryPrompts.CAPTURE,userContent,15,400);
        List<Long> eventIds = new ArrayList<>();
        List<CapturedEvent> captured=new ArrayList<>();
        for (String line : raw.split("\\R")) {
            String[] parts = line.trim().replaceFirst("^[-*\\d.、\\s]+", "").split("\\|", 5);
            if (parts.length != 5) continue;
            String content = limit(parts[4].trim(), 500);
            double score;
            try { score = Double.parseDouble(parts[2].trim()); }
            catch (NumberFormatException ignored) { continue; }
            if (!Double.isFinite(score)) continue;
                score = clampScore(score);
            double min = environment.getProperty("MEMORY_MIN_SCORE", Double.class, 0.3);
            if (content.isBlank() || score < min || metaNoise(content)) continue;
            String assertion = "fact".equals(parts[0].trim()) ? "fact" : "perception";
            String category = CATEGORIES.contains(parts[1].trim()) ? parts[1].trim() : "fact";
            String hint = parts[3].isBlank()||"-".equals(parts[3].trim()) ? null : limit(parts[3].trim(), 64);
            LocalDate occurred = resolveTimeHint(hint, LocalDate.now());
            if(content.length()<4)continue;
            CapturedEvent event=new CapturedEvent(limit(content,500),assertion,category,score,hint,occurred);
            int duplicate=-1;
            for(int index=0;index<captured.size();index++)if(similarity(captured.get(index).content,event.content)>=0.5){duplicate=index;break;}
            if(duplicate<0)captured.add(event);
            else {
                CapturedEvent old=captured.get(duplicate);
                CapturedEvent winner=event.score>old.score||(event.score==old.score&&event.content.length()>old.content.length())?event:old;
                String mergedAssertion="perception".equals(old.assertion)||"perception".equals(event.assertion)?"perception":winner.assertion;
                captured.set(duplicate,new CapturedEvent(winner.content,mergedAssertion,winner.category,winner.score,winner.hint,winner.occurred));
            }
        }
        for(CapturedEvent event:captured.stream().limit(5).toList()){
            Long id = insert(userId, "episodic", event.content, event.assertion, event.category, event.score, event.hint, event.occurred, null, conversationId);
            if (id != null && !eventIds.contains(id)) eventIds.add(id);
        }
        if (eventIds.isEmpty()) return;
        List<Map<String, Object>> beliefs = jdbc.queryForList(SELECT + " WHERE user_id=? AND track='semantic' AND superseded_by IS NULL AND archived_at IS NULL ORDER BY score DESC,mention_count DESC,id DESC LIMIT " + MAX_BELIEFS, userId);
        List<Map<String, Object>> events = new ArrayList<>();
        for (Long id : eventIds) events.addAll(jdbc.queryForList(SELECT + " WHERE id=? AND user_id=?", id, userId));
        List<Map<String,Object>> significant=significantEvents(events,environment.getProperty("MEMORY_BELIEF_MIN_SCORE",Double.class,0.4));
        if(significant.isEmpty())return;
        StringBuilder known = new StringBuilder();
        for(int index=0;index<beliefs.size();index++){if(index>0)known.append('\n');Map<String,Object> belief=beliefs.get(index);known.append(index+1).append(". ").append(belief.get("content")).append("（").append(belief.get("assertion")).append("）");}
        if(known.isEmpty())known.append("（暂无）");
        String eventLines=significant.stream().map(event->"- "+(event.get("occurredHint")==null?"":"["+event.get("occurredHint")+"] ")+event.get("content")+("perception".equals(event.get("assertion"))?"（用户的主观感受）":"（用户陈述的事实）")).reduce((a,b)->a+"\n"+b).orElse("");
        String actions;
        try { actions=memoryComplete(MemoryPrompts.CONSOLIDATE,"已有认识：\n"+known+"\n\n用户新说的事：\n"+eventLines+"\n\n输出：",20,500); }
        catch (RuntimeException exception) { log.warn("认知归纳失败，保留已记录事件: {}", exception.getMessage()); return; }
        String sourceIds = eventIds.stream().map(String::valueOf).reduce((a,b) -> a+","+b).orElse("");
        int additions = 0;
        for (String line : java.util.Arrays.stream(actions.split("\\R")).sorted(Comparator.comparing(value->Pattern.compile("(?i)(^|\\|)\\s*new\\s*\\|").matcher(value).find())).toList()) {
            String[] parts = line.trim().replaceFirst("^[-*]\\s+", "").split("\\|", -1);
            if (parts.length < 2) continue;
            int newIndex=-1;
            for(int field=0;field<parts.length;field++)if("new".equalsIgnoreCase(parts[field].trim())){newIndex=field;break;}
            if(newIndex>=0){
                if(parts.length-newIndex<5)continue;
                parts=java.util.Arrays.copyOfRange(parts,newIndex,parts.length);
                if (additions >= 3) continue;
                double score;
                try { score = Double.parseDouble(parts[3].trim()); } catch (NumberFormatException ignored) { continue; }
                if (!Double.isFinite(score)) continue;
                score=clampScore(score);
                if(score<0.3)continue;
                String newContent=String.join("|",java.util.Arrays.copyOfRange(parts,4,parts.length)).trim();
                if(newContent.isEmpty()||metaNoise(newContent))continue;
                String proposedCategory=CATEGORIES.contains(parts[2].trim())?parts[2].trim():"fact";
                String category=events.stream().anyMatch(event->proposedCategory.equals(event.get("category")))?proposedCategory:String.valueOf(events.stream().max(Comparator.comparingDouble(event->number(event.get("score")))).orElseThrow().get("category"));
                insert(userId, "semantic", limit(newContent,500), "fact".equals(parts[1].trim()) ? "fact" : "perception", category,score, null, null, sourceIds, conversationId);
                additions++;
                continue;
            }
            int index;
            try{double numbered=Double.parseDouble(parts[0].trim());if(!Double.isFinite(numbered)||numbered!=Math.rint(numbered)||numbered<1||numbered>beliefs.size())continue;index=(int)numbered-1;}catch(NumberFormatException ignored){continue;}
            if (index < 0 || index >= beliefs.size()) continue;
            Map<String, Object> old = beliefs.get(index);
            String action = parts[1].trim();
            if ("reinforce".equals(action)) {
                jdbc.update("UPDATE user_memory SET mention_count=mention_count+1 WHERE id=? AND user_id=?", old.get("id"), userId);
            } else if (("refine".equals(action) || "supersede".equals(action))&&parts.length>=4) {
                String content = limit(String.join("|",java.util.Arrays.copyOfRange(parts,3,parts.length)).trim(), 500);
                if (content.isBlank() || "-".equals(content) || metaNoise(content)) continue;
                String assertion = Set.of("fact","perception").contains(parts[2].trim())?parts[2].trim():String.valueOf(old.get("assertion"));
                applyNewWording(userId,old,content,assertion,eventIds,action,conversationId);
            }
        }
    }

    private Long insert(long userId, String track, String content, String assertion, String category, double score, String hint, LocalDate occurred, String sourceIds, String conversation) {
        if (content.isBlank()) return null;
        jdbc.update("INSERT INTO user_memory(user_id,track,content,assertion,category,score,occurred_hint,occurred_at,source_ids,source_conversation_id) VALUES(?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE mention_count=mention_count+1"+("episodic".equals(track)?",score=GREATEST(score,VALUES(score))":""), userId, track, content, assertion, category, score, hint, occurred == null ? null : java.sql.Date.valueOf(occurred), sourceIds, conversation);
        return jdbc.queryForObject("SELECT id FROM user_memory WHERE user_id=? AND track=? AND content=?", Long.class,userId,track,content);
    }

    static List<Map<String,Object>> significantEvents(List<Map<String,Object>> events,double threshold) {
        return events.stream().filter(event->number(event.get("score"))>=threshold).toList();
    }

    void applyNewWording(long userId,Map<String,Object> old,String content,String assertion,List<Long> eventIds,String action,String conversationId) {
        if(!Set.of("refine","supersede").contains(action)||content.equals(old.get("content")))return;
        String sources=mergeSourceIds(old.get("sourceIds"),eventIds);
        boolean refine="refine".equals(action)||similarity(content,String.valueOf(old.get("content")))>=0.7;
        List<Map<String,Object>> existing=jdbc.queryForList("SELECT id FROM user_memory WHERE user_id=? AND track='semantic' AND content=?",userId,content);
        if(!existing.isEmpty()) {
            long target=((Number)existing.get(0).get("id")).longValue();
            if(!refine)jdbc.update("UPDATE user_memory SET mention_count=mention_count+1 WHERE id=? AND user_id=?",target,userId);
            if(target!=((Number)old.get("id")).longValue())jdbc.update("UPDATE user_memory SET superseded_by=?,superseded_at=NOW() WHERE id=? AND user_id=?",target,old.get("id"),userId);
        }else if(refine) {
            jdbc.update("UPDATE user_memory SET content=?,mention_count=mention_count+1,assertion=?,source_ids=? WHERE id=? AND user_id=? AND track='semantic' AND superseded_by IS NULL",content,assertion,sources,old.get("id"),userId);
        }else {
            Long next=insert(userId,"semantic",content,assertion,String.valueOf(old.get("category")),Math.max(number(old.get("score")),0.6),null,null,sources,conversationId);
            if(next!=null&&next.longValue()!=((Number)old.get("id")).longValue())jdbc.update("UPDATE user_memory SET superseded_by=?,superseded_at=NOW() WHERE id=? AND user_id=?",next,old.get("id"),userId);
        }
    }

    static String mergeSourceIds(Object previous,List<Long> additions) {
        java.util.LinkedHashSet<Long> ids=new java.util.LinkedHashSet<>();
        if(previous!=null)for(String raw:String.valueOf(previous).split(","))try{long id=Long.parseLong(raw.trim());if(id>0)ids.add(id);}catch(NumberFormatException ignored){}
        for(Long id:additions)if(id!=null&&id>0)ids.add(id);
        StringBuilder result=new StringBuilder();
        for(Long id:ids){String item=(result.isEmpty()?"":",")+id;if(result.length()+item.length()>500)break;result.append(item);}
        return result.toString();
    }

    private String memoryComplete(String system,String user,int timeout,int maxTokens) {
        for(int attempt=0;;attempt++){
            try{return ai.complete(ai.memoryBaseUrl(),ai.memoryKey(),ai.memoryModel(),List.of(Map.of("role","system","content",system),Map.of("role","user","content",user)),Duration.ofSeconds(timeout),Map.of("temperature",0,"max_tokens",maxTokens));}
            catch(RuntimeException failure){
                boolean retryable=!(failure instanceof org.springframework.web.reactive.function.client.WebClientResponseException response)||response.getStatusCode().value()==429||response.getStatusCode().is5xxServerError();
                if(attempt>=1||!retryable)throw failure;
                reactor.core.publisher.Mono.delay(Duration.ofSeconds(1)).block();
            }
        }
    }

    void maintain(long userId) {
        List<Map<String, Object>> rows = jdbc.queryForList(SELECT + " WHERE user_id=? AND archived_at IS NULL AND superseded_by IS NULL ORDER BY score DESC,id DESC", userId);
        List<Map<String,Object>> beliefs=rows.stream().filter(row->"semantic".equals(row.get("track"))).sorted(Comparator.<Map<String,Object>>comparingDouble(MemoryService::effectiveScore).reversed()).toList();
        java.util.Set<Object> dropped=beliefs.stream().skip(MAX_BELIEFS).map(row->row.get("id")).collect(java.util.stream.Collectors.toSet());
        for (Map<String,Object> row : rows) {
            boolean semantic = "semantic".equals(row.get("track"));
            if ((semantic && dropped.contains(row.get("id"))) || (idleDays(row) >= 90 && effectiveScore(row) < 0.25)) jdbc.update("UPDATE user_memory SET archived_at=NOW() WHERE id=? AND user_id=?", row.get("id"),userId);
        }
    }

    @Scheduled(initialDelay = 30_000, fixedDelay = 86_400_000)
    public void maintainAllUsers() {
        if (!ai.memoryEnabled()) return;
        try {
            List<Long> users = jdbc.queryForList("SELECT DISTINCT user_id FROM user_memory WHERE archived_at IS NULL", Long.class);
            for (Long userId : users) enqueue(userId, () -> {
                try { withUserLock(userId, () -> maintain(userId)); }
                catch (RuntimeException exception) { log.warn("记忆维护失败: {}", exception.getClass().getSimpleName()); }
            });
        } catch (RuntimeException exception) { log.warn("记忆维护扫描失败: {}", exception.getClass().getSimpleName()); }
    }

    public static List<Map<String,Object>> selectBeliefs(List<Map<String,Object>> rows, int budget) {
        rows=new ArrayList<>(rows);
        rows.sort(Comparator.<Map<String,Object>>comparingDouble(MemoryService::effectiveScore).reversed());
        List<Map<String,Object>> picked = new ArrayList<>();
        Set<String> categories = new HashSet<>();
        int used = 0;
        for (Map<String,Object> row : rows) {
            String category = String.valueOf(row.get("category"));
            int length = String.valueOf(row.get("content")).length();
            if (categories.contains(category) || used + length > budget) continue;
            picked.add(row); categories.add(category); used += length;
        }
        for (Map<String,Object> row : rows) {
            int length = String.valueOf(row.get("content")).length();
            if (picked.contains(row) || used + length > budget) continue;
            picked.add(row); used += length;
        }
        return rows.stream().filter(picked::contains).toList();
    }

    private static List<Map<String,Object>> selectBudget(List<Map<String,Object>> rows,int budget,int max) {
        List<Map<String,Object>> selected = new ArrayList<>(); int used=0;
        for(Map<String,Object> row:rows) {int length=String.valueOf(row.get("content")).length();if(used+length>budget)continue;selected.add(row);used+=length;if(selected.size()>=max)break;}
        return selected;
    }

    public static double effectiveScore(Map<String,Object> row) {
        return effectiveScore(row,LocalDateTime.now());
    }

    static double effectiveScore(Map<String,Object> row,LocalDateTime now) {
        double base=number(row.get("score"))+Math.min(number(row.get("useCount")),5)*0.02+Math.min(Math.max(0,number(row.get("mentionCount"))-1),5)*0.02;
        return Math.min(1,Math.round(base*("semantic".equals(row.get("track"))?1:Math.max(0.3,Math.pow(0.5,idleDays(row,now)/60.0)))*10000)/10000.0);
    }

    private static long idleDays(Map<String,Object> row) { return idleDays(row,LocalDateTime.now()); }

    static long idleDays(Map<String,Object> row,LocalDateTime now) {
        Object value=row.get("lastUsedAt")==null?row.get("createdAt"):row.get("lastUsedAt");
        if(value==null)return 0;
        try { LocalDateTime date=value instanceof Timestamp t?t.toLocalDateTime():value instanceof LocalDateTime d?d:LocalDateTime.parse(String.valueOf(value).replace(' ','T'));return Math.max(0,Duration.between(date,now).toDays()); }
        catch(RuntimeException ignored){return 0;}
    }

    static String format(List<Map<String,Object>> beliefs,List<Map<String,Object>> events,List<Map<String,Object>> changes) {
        if(beliefs.isEmpty()&&events.isEmpty()&&changes.isEmpty())return "";
        List<String> sections=new ArrayList<>();
        Map<String,List<Map<String,Object>>> grouped=new LinkedHashMap<>();
        for(Map<String,Object> belief:beliefs)grouped.computeIfAbsent(String.valueOf(belief.get("category")),ignored->new ArrayList<>()).add(belief);
        if(!grouped.isEmpty())sections.add(grouped.entrySet().stream().map(entry->"【"+categoryLabel(entry.getKey())+"】\n"+entry.getValue().stream().map(row->"- "+assertionText(row)).reduce((a,b)->a+"\n"+b).orElse("")).reduce((a,b)->a+"\n"+b).orElse(""));
        if(!changes.isEmpty())sections.add("【出现过的变化】\n"+changes.stream().map(change->"- "+assertionText(castRow(change.get("current")))+"\n  （此前是："+((Map<?,?>)change.get("previous")).get("content")+"）").reduce((a,b)->a+"\n"+b).orElse(""));
        if(!events.isEmpty())sections.add("【近期提到的事】\n"+events.stream().map(row->"- ["+dateLabel(row)+(row.get("occurredAt")==null&&row.get("occurredHint")==null?" 提到":"")+"] "+row.get("content")).reduce((a,b)->a+"\n"+b).orElse(""));
        return "以下是你此前了解到的关于这位用户的信息，作为回应的背景：\n\n"+String.join("\n\n",sections)+"\n\n使用要求：\n1. 当作背景自然使用，不要逐条复述，也不要刻意说\"我记得你说过…\"\n2. 标着〔用户的主观感受〕的内容是**用户自己的判断**，不是客观事实，不要当结论陈述\n3. 用户这次没有提到的内容，不要主动挑起来说 —— 尤其是涉及隐私的部分\n4. 如果这些信息和用户当下说的对不上，以用户现在说的为准";
    }

    @SuppressWarnings("unchecked")
    private static Map<String,Object> castRow(Object value){return (Map<String,Object>)value;}
    private static String categoryLabel(String key){return switch(key){case "fact"->"身份背景";case "relationship"->"重要的人";case "goal"->"目标与计划";case "concern"->"反复出现的困扰";default->"稳定偏好";};}
    private static String dateLabel(Map<String,Object> row){Object value=row.get("occurredAt");if(value==null&&row.get("occurredHint")!=null)return String.valueOf(row.get("occurredHint"));if(value==null)value=row.get("createdAt");String text=String.valueOf(value);return text.substring(0,Math.min(10,text.length()));}
    private static String assertionText(Map<String,Object> row){return row.get("content")+("perception".equals(row.get("assertion"))?" 〔用户的主观感受〕":"");}
    private static double number(Object value){return value instanceof Number n?n.doubleValue():0;}
    private static double clampScore(double value){return Math.round(Math.min(1,Math.max(0,value))*100)/100.0;}
    private static String limit(String text,int max){return text.length()<=max?text:text.substring(0,max);}
    private static boolean metaNoise(String content){return content.matches("^(系统|助手|AI|人工智能|机器人|平台|软件|程序).*|.*((是否|能不能|会不会)记得之前|记不记得之前).*");}
    private static Recalled empty(){return new Recalled(List.of(),List.of(),List.of(),"","");}
    private record CapturedEvent(String content,String assertion,String category,double score,String hint,LocalDate occurred){}

    public static double similarity(String left,String right){Set<String>a=bigrams(left),b=bigrams(right);if(a.isEmpty()||b.isEmpty())return 0;Set<String>intersection=new HashSet<>(a);intersection.retainAll(b);return (double)intersection.size()/Math.min(a.size(),b.size());}
    private static Set<String>bigrams(String text){Set<String>set=new HashSet<>();for(int i=0;i+1<text.length();i++)set.add(text.substring(i,i+2));return set;}

    public static LocalDate resolveTimeHint(String hint,LocalDate today){
        if(hint==null||hint.isBlank())return null;
        if(hint.contains("前天"))return today.minusDays(2);
        if(hint.matches(".*(昨天|昨晚|昨儿).*"))return today.minusDays(1);
        if(hint.matches(".*(今天|今早|今晚|刚刚|刚才|目前|现在|眼下).*"))return today;
        if(hint.matches(".*(上周|上星期).*"))return today.minusWeeks(1);
        if(hint.matches(".*(上个月|上月).*"))return today.minusMonths(1);
        if(hint.contains("半个月"))return today.minusDays(15);
        if(hint.contains("去年"))return today.minusYears(1);
        try {return LocalDate.parse(hint);}catch(RuntimeException ignored){ }
        Matcher months=Pattern.compile("([0-9一二两三四五六七八九十]+)\\s*(?:个)?月\\s*(前|以前|之前|后|以后|之后)").matcher(hint);
        if(months.find()){
            if(months.group(2).endsWith("后"))return null;
            int n=chineseNumber(months.group(1));if(n<0)return null;
            try{return today.minusMonths(n);}catch(java.time.DateTimeException ignored){return null;}
        }
        Matcher date=Pattern.compile("(?:(\\d{4})\\s*年\\s*)?(\\d{1,2})\\s*月(?:\\s*(\\d{1,2})\\s*[日号])?").matcher(hint);
        if(date.find()){
            try {int year=date.group(1)==null?today.getYear():Integer.parseInt(date.group(1));int month=Integer.parseInt(date.group(2));int day=date.group(3)==null?1:Integer.parseInt(date.group(3));LocalDate result=LocalDate.of(year,month,day);if(date.group(1)==null&&month>today.getMonthValue())result=result.minusYears(1);return result;}catch(RuntimeException ignored){return null;}
        }
        Matcher match=Pattern.compile("([0-9一二两三四五六七八九十]+)\\s*(?:个)?(天|周|月)").matcher(hint);
        if(match.find()){
            if(hint.substring(match.end()).matches("\\s*(后|以后|之后).*"))return null;
            int n=chineseNumber(match.group(1));if(n<0)return null;
            try{return switch(match.group(2)){case "天"->today.minusDays(n);case "周"->today.minusWeeks(n);default->today.minusMonths(n);};}catch(java.time.DateTimeException ignored){return null;}
        }
        return null;
    }
    private static int chineseNumber(String text){try{return Integer.parseInt(text);}catch(NumberFormatException ignored){}String digits="零一二三四五六七八九";text=text.replace('两','二');if(text.equals("十"))return 10;int ten=text.indexOf('十');if(ten>=0)return(ten==0?1:digits.indexOf(text.charAt(0)))*10+(ten+1<text.length()?digits.indexOf(text.charAt(ten+1)):0);return text.length()==1?digits.indexOf(text.charAt(0)):-1;}

    @PreDestroy
    public void close(){background.dispose();}
}
