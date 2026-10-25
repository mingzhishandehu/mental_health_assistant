package org.example.aispingboot.controller;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.example.aispingboot.AiService.PsychologicalSupportService;
import org.example.aispingboot.AiService.StructOutPut;
import org.example.aispingboot.DTO.command.ConsultationSessionCreateDTO;
import org.example.aispingboot.DTO.command.ConsultationStreamDTO;
import org.example.aispingboot.common.Result;
import org.example.aispingboot.common.ResultCode;
import org.example.aispingboot.service.AppDataService;
import org.example.aispingboot.util.AuthContext;
import org.example.aispingboot.util.JwtTokenUtil;
import org.example.aispingboot.service.PrivacyService;
import org.example.aispingboot.service.MemoryService;
import org.example.aispingboot.exception.BusinessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Flux;

import java.time.Duration;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/psychological-chat")
public class PsychologicalChat {
    @Autowired
    private PsychologicalSupportService psychologicalSupportService;
    @Autowired
    private AppDataService dataService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PrivacyService privacy;
    @Autowired private MemoryService memories;

    @PostMapping("/session/start")
    public Result<StructOutPut.StreamChatSession> startSession(@RequestBody ConsultationSessionCreateDTO createDTO) {
        Long userId = AuthContext.currentUserId();
        return Result.ok(psychologicalSupportService.startSession(userId, createDTO));
    }

    @PostMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public Flux<ServerSentEvent<String>> streamChat(@RequestBody ConsultationStreamDTO streamDTO) {
        long userId = AuthContext.currentUserId();
        return psychologicalSupportService.streamPsychologicalChat(streamDTO.getSessionId(), streamDTO.getUserMessage(), userId);
    }

    @GetMapping("/sessions")
    public Result<Map<String, Object>> sessions(@RequestParam Map<String, String> params, HttpServletRequest request) {
        Map<String,Object> page = dataService.sessionPage(params);
        if (page.get("records") instanceof List<?> records) for (Object item : records) {
            if (item instanceof Map<?,?> row && row.get("userId") instanceof Number owner && row.get("id") instanceof Number id) {
                try {
                    privacy.recordAdminAccess(request, owner.longValue(), "consultation_session", id.longValue(), "list");
                } catch (BusinessException exception) {
                    // 属主在翻页间隙被注销：只影响这一行的审计，不应让整个列表 404
                }
            }
        }
        return Result.ok(page);
    }

    @DeleteMapping("/sessions/{sessionId}")
    public Result<Void> deleteSession(@PathVariable long sessionId) {
        long owner = requireAccess(sessionId);
        memories.invalidatePending(owner);
        memories.withUserLock(owner, () -> {
            psychologicalSupportService.cancelSession(sessionId);
            dataService.deleteSession(sessionId);
        });
        return Result.ok();
    }

    @PutMapping("/sessions/{sessionId}/title")
    public Result<Void> renameSession(@PathVariable long sessionId, @RequestBody Map<String,Object> body) {
        dataService.renameSession(sessionId, body.get("sessionTitle") instanceof String title ? title : "");
        return Result.ok();
    }

    @GetMapping("/sessions/{sessionId}/messages")
    public Result<List<Map<String, Object>>> messages(@PathVariable long sessionId, HttpServletRequest request) {
        long owner = requireAccess(sessionId);
        List<Map<String,Object>> records = dataService.sessionMessages(sessionId);
        privacy.recordAdminAccess(request, owner, "session", sessionId, "read");
        return Result.ok(records);
    }

    @GetMapping("/session/{sessionId}/emotion")
    public Result<Map<String, Object>> emotion(@PathVariable String sessionId, HttpServletRequest request) {
        Long id = psychologicalSupportService.extractSessionId(sessionId.startsWith("session_") ? sessionId : "session_" + sessionId);
        if (id == null) throw new BusinessException("400", "会话ID格式错误");
        long owner = requireAccess(id);
        Map<String,Object> analysis = dataService.sessionEmotion(id);
        privacy.recordAdminAccess(request, owner, "consultation_session", id, "view_emotion");
        return Result.ok(analysis);
    }

    private long requireAccess(long sessionId) {
        if (sessionId <= 0) throw new BusinessException("400", "会话ID格式错误");
        List<Map<String,Object>> rows = jdbc.queryForList("SELECT user_id AS userId FROM consultation_session WHERE id=?", sessionId);
        if (rows.isEmpty()) throw new BusinessException("404", "会话不存在");
        long owner = ((Number) rows.get(0).get("userId")).longValue();
        if (owner != AuthContext.currentUserId() && !AuthContext.isSuperAdmin()) throw new BusinessException("无权访问该会话");
        return owner;
    }
}
