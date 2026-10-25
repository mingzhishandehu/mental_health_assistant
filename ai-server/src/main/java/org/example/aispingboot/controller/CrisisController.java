package org.example.aispingboot.controller;

import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.CrisisService;
import org.example.aispingboot.util.AuthContext;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.beans.factory.annotation.Autowired;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

@RestController
@RequestMapping("/api/crisis")
public class CrisisController {
    private static final Logger log = LoggerFactory.getLogger(CrisisController.class);
    private final CrisisService crisis;
    private final ScheduledExecutorService streams;

    @Autowired
    public CrisisController(CrisisService crisis) {
        this(crisis, Executors.newScheduledThreadPool(2, task -> {
            Thread thread = new Thread(task, "crisis-alert-stream");
            thread.setDaemon(true);
            return thread;
        }));
    }

    CrisisController(CrisisService crisis, ScheduledExecutorService streams) { this.crisis = crisis; this.streams = streams; }

    SseEmitter createEmitter() { return new SseEmitter(TimeUnit.MINUTES.toMillis(30)); }

    @GetMapping("/alerts")
    public Result<List<Map<String, Object>>> alerts(@RequestParam(defaultValue = "50") int limit,
                                                   @RequestParam(required = false) String status) {
        return Result.ok(crisis.listAlerts(limit, status));
    }

    @GetMapping("/alerts/pending-count")
    public Result<Map<String, Long>> pendingCount() {
        AuthContext.requireAdmin();
        return Result.ok(Map.of("count", crisis.countPendingAlerts()));
    }

    @GetMapping("/alerts/{alertId}/messages")
    public Result<List<Map<String, Object>>> messages(@PathVariable long alertId, HttpServletRequest request) {
        return Result.ok(crisis.sessionMessagesByAlert(alertId, request));
    }

    @GetMapping("/alerts/{alertId}/contact")
    public Result<Map<String, Object>> contact(@PathVariable long alertId, HttpServletRequest request) {
        return Result.ok(crisis.getUserContact(alertId, request));
    }

    @GetMapping("/contact-views")
    public Result<List<Map<String, Object>>> contactViews(@RequestParam(defaultValue = "100") int limit) {
        return Result.ok(crisis.listContactViews(limit));
    }

    @PutMapping("/alerts/{alertId}/handle")
    public Result<Void> handle(@PathVariable long alertId, @RequestBody(required = false) Map<String, String> data) {
        crisis.handleAlert(alertId, data == null ? null : data.get("note"), data == null ? null : data.get("referral"));
        return Result.ok();
    }

    @PutMapping("/alerts/{alertId}/unhandle")
    public Result<Void> unhandle(@PathVariable long alertId) { crisis.unhandleAlert(alertId); return Result.ok(); }

    @GetMapping(value = "/alerts/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream(HttpServletResponse response) {
        AuthContext.requireAdmin();
        long adminId = AuthContext.currentUserId();
        AtomicLong latest = new AtomicLong(crisis.maxAlertId());
        response.setHeader("Cache-Control", "no-cache, no-transform");
        response.setHeader("X-Accel-Buffering", "no");
        response.setHeader("Connection", "keep-alive");
        SseEmitter emitter = createEmitter();
        AtomicReference<ScheduledFuture<?>> task = new AtomicReference<>();
        AtomicBoolean closed = new AtomicBoolean();
        Runnable cancel = () -> {
            closed.set(true);
            ScheduledFuture<?> future = task.get();
            if (future != null) future.cancel(false);
        };
        emitter.onCompletion(cancel);
        emitter.onTimeout(() -> { cancel.run(); emitter.complete(); });
        emitter.onError(error -> cancel.run());
        ScheduledFuture<?> future = streams.scheduleWithFixedDelay(() -> {
            if (closed.get()) return;
            try {
                if (!crisis.canMonitor(adminId)) { cancel.run(); emitter.complete(); return; }
                long id = crisis.maxAlertId();
                if (id > latest.get()) {
                    emitter.send(SseEmitter.event().name("alert").data(Map.of("latestId", id, "pending", crisis.countPendingAlerts())));
                    latest.set(id);
                } else {
                    emitter.send(SseEmitter.event().comment("ping"));
                }
            } catch (IOException exception) {
                cancel.run();
                emitter.complete();
            } catch (RuntimeException exception) {
                log.warn("危机预警流查询暂未完成，将在下轮重试，error={}", exception.getClass().getSimpleName());
            }
        }, 0, 3, TimeUnit.SECONDS);
        task.set(future);
        if (closed.get()) future.cancel(false);
        return emitter;
    }

    @PreDestroy
    public void close() { streams.shutdownNow(); }
}
