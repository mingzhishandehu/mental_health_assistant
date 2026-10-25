package org.example.aispingboot.controller;

import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.AppDataService;
import org.example.aispingboot.service.TraceStatsService;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/data-analytics")
public class AnalyticsController {
    private final AppDataService dataService;
    private final TraceStatsService traces;

    public AnalyticsController(AppDataService dataService, TraceStatsService traces) {
        this.dataService = dataService;
        this.traces = traces;
    }

    @GetMapping("/overview")
    public Result<Map<String, Object>> overview() {
        return Result.ok(dataService.analytics());
    }

    @GetMapping("/trace-stats")
    public Result<Map<String, Object>> traceStats(@RequestParam(defaultValue = "24") int hours) {
        return Result.ok(traces.collect(hours));
    }
}
