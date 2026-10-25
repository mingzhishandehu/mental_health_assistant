package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class AttemptLimiter {
    private final ConcurrentHashMap<String, Window> windows = new ConcurrentHashMap<>();
    public void take(String scope, String key, int limit, long durationMs) {
        if (org.springframework.web.context.request.RequestContextHolder.getRequestAttributes()
                instanceof org.springframework.web.context.request.ServletRequestAttributes attributes && attributes.getResponse() != null) {
            attributes.getResponse().setHeader("Retry-After", String.valueOf((durationMs + 999) / 1000));
        }
        String canonical = key == null ? "" : key.trim().toLowerCase(Locale.ROOT);
        if (canonical.isEmpty() && scope.endsWith("-account")) return;
        if (canonical.length() > 256) canonical = canonical.substring(0, 256);
        String bucket = scope + ":" + canonical;
        long now = System.currentTimeMillis();
        if (windows.size() >= 20_000 && !windows.containsKey(bucket)) reject(60);
        Window window = windows.compute(bucket, (ignored, old) -> old == null || old.end <= now ? new Window(now + durationMs) : old);
        synchronized (window) {
            if (window.count >= limit) reject(Math.max(1, (durationMs + 999) / 1000));
            window.count++;
        }
    }
    private void reject(long seconds) { throw new BusinessException("429", "操作过于频繁，请稍后再试", seconds); }
    @Scheduled(fixedDelay = 60000)
    public void clean() {
        long now = System.currentTimeMillis();
        windows.entrySet().removeIf(entry -> entry.getValue().end <= now);
    }
    private static final class Window { final long end; int count; Window(long end) { this.end = end; } }
}

