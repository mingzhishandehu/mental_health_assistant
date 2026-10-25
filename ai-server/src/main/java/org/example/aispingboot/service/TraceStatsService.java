package org.example.aispingboot.service;

import org.example.aispingboot.util.AuthContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

@Service
public class TraceStatsService {
    private final JdbcTemplate jdbc;
    public TraceStatsService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public Map<String, Object> collect(int requestedHours) {
        AuthContext.requireAdmin();
        int hours = Math.max(1, Math.min(720, requestedHours));
        var rows = jdbc.queryForList("SELECT current_state AS state,first_token_ms AS firstTokenMs,total_ms AS totalMs,"
                + "risk_screen_status AS risk,rag_status AS rag,tool_status AS tool FROM chat_trace WHERE created_at>?",
                Timestamp.valueOf(LocalDateTime.now().minusHours(hours)));
        Map<String, Long> states = new LinkedHashMap<>();
        Map<String, Long> risk = new LinkedHashMap<>();
        for (String key : List.of("clean", "concern", "alert", "crisis", "ruleOnly")) risk.put(key, 0L);
        List<Long> first = new ArrayList<>(), totals = new ArrayList<>();
        int attempted = 0, hit = 0, miss = 0, bad = 0, toolRequests = 0, success = 0, failed = 0;
        for (var row : rows) {
            String state = text(row.get("state"));
            states.merge(state, 1L, Long::sum);
            if (!state.equals("mock") && row.get("firstTokenMs") instanceof Number n) {
                first.add(n.longValue());
                if (row.get("totalMs") instanceof Number total) totals.add(total.longValue());
            }
            String rag = text(row.get("rag"));
            if (!rag.isEmpty() && !rag.equals("disabled")) attempted++;
            if (rag.startsWith("hit")) hit++;
            else if (rag.equals("miss")) miss++;
            else if (rag.equals("timeout") || rag.equals("error")) bad++;
            String r = text(row.get("risk"));
            if (r.equals("rule_only")) r = "ruleOnly";
            if (risk.containsKey(r)) risk.merge(r, 1L, Long::sum);
            String tool = text(row.get("tool"));
            if (!tool.isEmpty() && !tool.equals("none")) {
                toolRequests++;
                success += count(tool, "success");
                failed += count(tool, "failed");
            }
        }
        first.sort(Long::compare); totals.sort(Long::compare);
        Map<String, Object> latency = new LinkedHashMap<>();
        latency.put("sampleSize", first.size());
        latency.put("firstTokenP50", percentile(first, .5)); latency.put("firstTokenP95", percentile(first, .95));
        latency.put("firstTokenAvg", first.isEmpty() ? null : Math.round(first.stream().mapToLong(Long::longValue).average().orElse(0)));
        latency.put("totalP50", percentile(totals, .5)); latency.put("totalP95", percentile(totals, .95));
        Map<String, Object> rag = new LinkedHashMap<>(Map.of("attempted", attempted, "hit", hit, "miss", miss, "timeoutOrError", bad));
        rag.put("hitRate", ratio(hit, attempted));
        Map<String, Object> tool = new LinkedHashMap<>(Map.of("requests", toolRequests, "calls", success + failed, "success", success, "failed", failed));
        tool.put("successRate", ratio(success, success + failed));
        return Map.of("windowHours", hours, "total", rows.size(), "stateCounts", states, "latency", latency, "rag", rag, "risk", risk, "tool", tool);
    }
    private static Long percentile(List<Long> values, double p) { return values.isEmpty() ? null : values.get(Math.max(0, (int)Math.ceil(p * values.size()) - 1)); }
    private static Double ratio(long n, long d) { return d == 0 ? null : Math.round(n * 10000.0 / d) / 10000.0; }
    private static String text(Object value) { return value == null ? "" : value.toString(); }
    private static int count(String value, String name) { var m = Pattern.compile(name + ":(\\d+)").matcher(value); return m.find() ? Integer.parseInt(m.group(1)) : 0; }
}

