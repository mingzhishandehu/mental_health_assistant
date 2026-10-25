package org.example.aispingboot.config;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AdminInitializerTest {
    @Test
    void initializationSupportsConfiguredLongUnicodePasswords() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject("SELECT COUNT(*) FROM `user` WHERE user_type = 2", Integer.class)).thenReturn(0);
        when(jdbc.queryForObject("SELECT COUNT(*) FROM `user` WHERE username = ?", Integer.class, "admin")).thenReturn(0);
        String password = "a" + "密".repeat(25);
        AdminInitializer initializer = new AdminInitializer(jdbc);
        ReflectionTestUtils.setField(initializer, "username", "admin");
        ReflectionTestUtils.setField(initializer, "password", password);
        ReflectionTestUtils.setField(initializer, "initEnabled", true);
        List<String> hashes = new ArrayList<>();
        doAnswer(invocation -> { hashes.add(invocation.getArgument(3, String.class)); return 1; })
                .when(jdbc).update(contains("INSERT INTO `user`"), any(Object[].class));

        initializer.run();

        assertEquals(1, hashes.size());
        assertTrue(new BCryptPasswordEncoder().matches(password, hashes.get(0)));
    }
}
