package org.example.aispingboot.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class CrisisRuleParityTest {
    @Test
    void everyKeywordAndTheOriginalEvaluationSetKeepTheirExactRuleResults() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        try (var input = getClass().getResourceAsStream("/parity/crisis-rules.json")) {
            JsonNode cases = mapper.readTree(input);
            assertEquals(171, cases.size());
            for (JsonNode item : cases) {
                String message = item.get("message").asText();
                List<String> hits = CrisisService.matchKeywords(message);
                assertEquals(mapper.convertValue(item.get("hits"), new TypeReference<List<String>>() {}), hits, message);
                CrisisService.Assessment actual = CrisisService.ruleBasedAssessment(hits);
                if (item.get("expected").isNull()) assertNull(actual, message);
                else {
                    assertNotNull(actual, message);
                    assertEquals(item.get("expected"), mapper.valueToTree(Map.of("score", actual.score(), "level", actual.level(),
                            "reason", actual.reason(), "mode", actual.mode())), message);
                }
            }
        }
    }
}
