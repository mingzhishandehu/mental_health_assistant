package org.example.aispingboot.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.example.aispingboot.util.PasswordHashing;
import org.springframework.stereotype.Component;

@Component
public class AdminInitializer implements CommandLineRunner {
    private final JdbcTemplate jdbcTemplate;

    @Value("${app.admin.username:admin}")
    private String username;

    @Value("${app.admin.password:}")
    private String password;

    @Value("${app.admin.init:true}")
    private boolean initEnabled;

    public AdminInitializer(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public void run(String... args) {
        if (!initEnabled) return;
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM `user` WHERE user_type = 2",
                Integer.class
        );
        if (count != null && count == 0 && password != null && password.length() >= 12 && !"admin123456".equals(password)) {
            Integer usernameCount = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM `user` WHERE username = ?",
                    Integer.class,
                    username
            );
            if (usernameCount != null && usernameCount == 0) {
                jdbcTemplate.update(
                        "INSERT INTO `user`(username, email, password, nickname, user_type, status, is_super_admin) VALUES(?,?,?,?,2,1,1)",
                        username,
                        username + "@local.test",
                        PasswordHashing.encode(password),
                        "系统管理员"
                );
            }
        }
    }
}
