package org.example.aispingboot.controller;

import org.example.aispingboot.common.Result;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.Map;

@RestController
@RequestMapping("/api/health")
public class HealthController {
    private final JdbcTemplate jdbcTemplate;
    private volatile boolean initialized;

    public HealthController(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void markReady() { initialized = true; }

    @org.springframework.context.event.EventListener(org.springframework.context.event.ContextClosedEvent.class)
    public void markStopping() { initialized = false; }

    @GetMapping("/live")
    public Result<Map<String, String>> live() {
        return Result.ok(Map.of("service", "ai-server", "status", "ok", "time", Instant.now().toString()));
    }

    @GetMapping("/ready")
    public ResponseEntity<Result<Map<String, String>>> ready() {
        if (!initialized) return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(Result.error("503", "服务尚未就绪", null));
        try {
            jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            return ResponseEntity.ok(Result.ok(Map.of("service", "ai-server", "status", "ready", "time", Instant.now().toString())));
        } catch (RuntimeException exception) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(Result.error("503", "服务尚未就绪", null));
        }
    }
}
