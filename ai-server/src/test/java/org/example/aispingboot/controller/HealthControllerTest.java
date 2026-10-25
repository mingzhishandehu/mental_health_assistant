package org.example.aispingboot.controller;

import org.example.aispingboot.common.GlobarExceptionHandler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class HealthControllerTest {
    private JdbcTemplate jdbc;
    private MockMvc http;
    private HealthController controller;

    @BeforeEach void setUp() {
        jdbc = mock(JdbcTemplate.class);
        controller = new HealthController(jdbc);
        controller.markReady();
        http = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new GlobarExceptionHandler()).build();
    }

    @Test void readinessWaitsForStartupRunnersAndStopsBeforeDatabaseChecks() throws Exception {
        controller.markStopping();
        http.perform(get("/api/health/ready")).andExpect(status().isServiceUnavailable());
        verifyNoInteractions(jdbc);
    }

    @Test void livenessDoesNotDependOnTheDatabase() throws Exception {
        http.perform(get("/api/health/live")).andExpect(status().isOk()).andExpect(jsonPath("data.status").value("ok"));
        verifyNoInteractions(jdbc);
    }

    @Test void readinessProbesTheDatabase() throws Exception {
        when(jdbc.queryForObject("SELECT 1", Integer.class)).thenReturn(1);
        http.perform(get("/api/health/ready")).andExpect(status().isOk()).andExpect(jsonPath("data.status").value("ready"));
        verify(jdbc).queryForObject("SELECT 1", Integer.class);
    }

    @Test void unavailableDatabaseReturns503WithoutDatabaseDetails() throws Exception {
        when(jdbc.queryForObject("SELECT 1", Integer.class)).thenThrow(new DataAccessResourceFailureException("private-database-url"));
        http.perform(get("/api/health/ready")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("code").value("503")).andExpect(jsonPath("msg").value("服务尚未就绪"))
                .andExpect(content().string(not(containsString("private-database-url"))));
    }
}
