package org.example.aispingboot.controller;


import org.example.aispingboot.common.Result;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class Test {
    @GetMapping("/test")
    public Result<java.util.Map<String, String>> test() {
        return Result.ok(java.util.Map.of("service", "ai-server", "status", "ok", "time", java.time.Instant.now().toString()));
    }
}
