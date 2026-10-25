package org.example.aispingboot.config;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

public class DotEnvEnvironment implements EnvironmentPostProcessor, Ordered {
    private static final Pattern ENTRY = Pattern.compile("^(?:export\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.*)$");

    @Override public int getOrder() { return ConfigDataEnvironmentPostProcessor.ORDER + 1; }

    @Override public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        Path file = Path.of(".env");
        try {
            if (Files.isRegularFile(file)) {
                Map<String, Object> values = parse(Files.readString(file, StandardCharsets.UTF_8));
                environment.getPropertySources().addAfter(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME,
                        new MapPropertySource("dotenv-compatible", values));
            }
        } catch (java.io.IOException exception) {
            throw new IllegalStateException("无法读取 .env 配置", exception);
        }
        String password = environment.getProperty("DB_PASSWORD", "").trim();
        if ("production".equals(environment.getProperty("NODE_ENV")) && password.isEmpty()) {
            throw new IllegalStateException("DB_PASSWORD must be configured in production");
        }
        // Preserve process/command-line precedence while applying the existing password normalization.
        if (environment.containsProperty("DB_PASSWORD")) {
            environment.getPropertySources().addFirst(new MapPropertySource("normalized-database-password", Map.of("DB_PASSWORD", password)));
        }
    }

    static Map<String, Object> parse(String source) {
        Map<String, Object> values = new LinkedHashMap<>();
        for (String line : source.replace("\r\n", "\n").split("\n")) {
            var matcher = ENTRY.matcher(line.strip());
            if (!matcher.matches()) continue;
            String value = matcher.group(2).strip();
            if (value.startsWith("\"") || value.startsWith("'") || value.startsWith("`")) {
                char quote = value.charAt(0);
                int end = 1;
                while (end < value.length()) {
                    if (value.charAt(end) == quote && (end == 0 || value.charAt(end - 1) != '\\')) break;
                    end++;
                }
                value = value.substring(1, end);
                if (quote == '"') value = value.replace("\\n", "\n").replace("\\r", "\r");
            } else {
                int comment = value.indexOf('#');
                if (comment >= 0) value = value.substring(0, comment).strip();
            }
            values.put(matcher.group(1), value);
        }
        return values;
    }
}
