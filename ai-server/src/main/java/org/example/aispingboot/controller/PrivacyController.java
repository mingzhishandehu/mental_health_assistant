package org.example.aispingboot.controller;

import jakarta.servlet.http.HttpServletRequest;
import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.PrivacyService;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
public class PrivacyController {
    private final PrivacyService privacy;

    public PrivacyController(PrivacyService privacy) {
        this.privacy = privacy;
    }

    @GetMapping({"/api/privacy/policy", "/api/memory/policy"})
    public Result<Map<String, Object>> policy() { return Result.ok(privacy.privacyPolicy()); }

    @GetMapping({"/api/privacy/crisis-resources", "/api/memory/crisis-resources", "/api/crisis/resources"})
    public Result<List<Map<String, String>>> resources() { return Result.ok(PrivacyService.CRISIS_RESOURCES); }

    @GetMapping({"/api/privacy/consent", "/api/memory/consent"})
    public Result<Map<String, Object>> consent() { return Result.ok(privacy.getConsent()); }

    @PostMapping({"/api/privacy/consent", "/api/memory/consent"})
    public Result<Map<String, Object>> saveConsent(HttpServletRequest request, @RequestBody(required = false) Map<String, Object> body) {
        if (body == null) body = Map.of();
        Object version = body.get("policyVersion");
        return Result.ok(privacy.saveConsent(request, Boolean.TRUE.equals(body.get("accepted")), version == null ? null : String.valueOf(version)));
    }

    @GetMapping({"/api/privacy/memories", "/api/privacy", "/api/privacy/", "/api/memory", "/api/memory/", "/api/memory/memories"})
    public Result<List<Map<String, Object>>> memories() { return Result.ok(privacy.listMemories()); }

    @DeleteMapping({"/api/privacy/memories/{id}", "/api/privacy/{id:\\d+}", "/api/memory/{id:\\d+}", "/api/memory/memories/{id}"})
    public Result<Void> deleteMemory(@PathVariable long id) { privacy.deleteMemory(id); return Result.ok(); }

    @GetMapping({"/api/privacy/access-logs", "/api/memory/access-logs"})
    public Result<List<Map<String, Object>>> accessLogs() { return Result.ok(privacy.listAccessLogs()); }

    @GetMapping({"/api/privacy/admin-access-logs", "/api/memory/admin-access-logs"})
    public Result<List<Map<String, Object>>> adminAccessLogs() { return Result.ok(privacy.listAdminAccessLogs()); }

    @DeleteMapping({"/api/privacy/sessions", "/api/memory/sessions"})
    public Result<Void> deleteSessions() { privacy.deleteSessions(); return Result.ok(); }

    @DeleteMapping({"/api/privacy/diaries", "/api/memory/diaries"})
    public Result<Void> deleteDiaries() { privacy.deleteDiaries(); return Result.ok(); }

    @DeleteMapping({"/api/privacy/diaries/{id}", "/api/memory/diaries/{id}"})
    public Result<Void> deleteDiary(@PathVariable long id) { privacy.deleteDiary(id); return Result.ok(); }

    @DeleteMapping({"/api/privacy/account", "/api/memory/account"})
    public Result<Map<String, Boolean>> deleteAccount() { privacy.deleteAccount(); return Result.ok(Map.of("deleted", true)); }
}
