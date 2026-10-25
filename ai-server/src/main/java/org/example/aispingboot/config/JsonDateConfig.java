package org.example.aispingboot.config;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.SerializerProvider;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import java.io.IOException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

@Configuration
public class JsonDateConfig {
    private static final DateTimeFormatter DATETIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");

    @Bean
    Jackson2ObjectMapperBuilderCustomizer databaseDates() {
        return builder -> {
            builder.serializerByType(LocalDateTime.class, new JsonSerializer<LocalDateTime>() {
                @Override public void serialize(LocalDateTime value, JsonGenerator json, SerializerProvider provider) throws IOException {
                    json.writeString(DATETIME.format(value));
                }
            });
            builder.serializerByType(java.sql.Timestamp.class, new JsonSerializer<java.sql.Timestamp>() {
                @Override public void serialize(java.sql.Timestamp value, JsonGenerator json, SerializerProvider provider) throws IOException {
                    json.writeString(DATETIME.format(value.toLocalDateTime()));
                }
            });
            builder.serializerByType(java.sql.Date.class, new JsonSerializer<java.sql.Date>() {
                @Override public void serialize(java.sql.Date value, JsonGenerator json, SerializerProvider provider) throws IOException {
                    json.writeString(value.toLocalDate().toString());
                }
            });
            builder.serializerByType(java.math.BigDecimal.class, new JsonSerializer<java.math.BigDecimal>() {
                @Override public void serialize(java.math.BigDecimal value, JsonGenerator json, SerializerProvider provider) throws IOException {
                    json.writeString(value.toPlainString());
                }
            });
        };
    }
}
