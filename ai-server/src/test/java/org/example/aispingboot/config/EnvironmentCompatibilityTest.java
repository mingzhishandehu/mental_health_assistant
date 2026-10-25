package org.example.aispingboot.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class EnvironmentCompatibilityTest {
    @Test void dotenvKeepsUnicodeBackslashesQuotedSecretsAndCommentRules() {
        var values = DotEnvEnvironment.parse("export JWT_SECRET='abc# xyz'\nDB_PASSWORD=  \"a\\b#中文\" # ignored\n"
                + "UPLOAD_DIR=C:\\tmp\\uploads\nESCAPED=\"first\\nsecond\\r\"\nEMPTY=\n# ignored\nVALUE=hello # comment");
        assertEquals("abc# xyz", values.get("JWT_SECRET"));
        assertEquals("a\\b#中文", values.get("DB_PASSWORD"));
        assertEquals("C:\\tmp\\uploads", values.get("UPLOAD_DIR"));
        assertEquals("first\nsecond\r", values.get("ESCAPED"));
        assertEquals("", values.get("EMPTY"));
        assertEquals("hello", values.get("VALUE"));
    }

    @Test void jwtValidationAndSigningUseTheSameTrimmedSecret() {
        JwtConfig jwt = new JwtConfig();
        jwt.setSecret(" 0123456789abcdef0123456789abcdef ");
        jwt.validate();
        assertEquals("0123456789abcdef0123456789abcdef", jwt.getSecret());
        jwt.setSecret(" change-this-jwt-secret-in-production ");
        assertThrows(IllegalStateException.class, jwt::validate);
    }

    @Test void databaseDateAndDecimalResponsesKeepTheirExistingWireFormat() throws Exception {
        Jackson2ObjectMapperBuilder builder = new Jackson2ObjectMapperBuilder();
        new JsonDateConfig().databaseDates().customize(builder);
        ObjectMapper json = builder.build();
        String encoded = json.writeValueAsString(Map.of("createdAt", LocalDateTime.of(2026, 10, 15, 12, 30, 45, 123000000),
                "score", new BigDecimal("0.50"), "date", java.sql.Date.valueOf("2026-10-15")));
        var tree = json.readTree(encoded);
        assertEquals("2026-10-15 12:30:45", tree.path("createdAt").asText());
        assertEquals("0.50", tree.path("score").asText());
        assertTrue(tree.path("score").isTextual());
        assertEquals("2026-10-15", tree.path("date").asText());
    }
}
