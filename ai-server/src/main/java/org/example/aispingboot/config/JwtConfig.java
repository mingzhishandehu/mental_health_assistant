package org.example.aispingboot.config;


import jakarta.annotation.PostConstruct;
import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Data
@Component
@ConfigurationProperties(prefix="jwt")
public class JwtConfig {
    private String secret;
    private long expiration;
    private long refreshExpiration;
    private String header;
    private String tokenPrefix;

    @PostConstruct
    void validate() {
        if (secret != null) secret = secret.trim();
        if (secret == null || secret.isBlank()
                || "change-this-jwt-secret-in-production".equals(secret)
                || secret.length() < 32) {
            throw new IllegalStateException("JWT_SECRET must be configured with at least 32 random characters");
        }
    }
}
