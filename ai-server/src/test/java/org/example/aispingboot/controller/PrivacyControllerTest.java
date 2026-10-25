package org.example.aispingboot.controller;

import org.example.aispingboot.service.PrivacyService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Map;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class PrivacyControllerTest {
    @Test
    void theMemoryPrefixKeepsAllOriginalPrivacyRouterAliases() throws Exception {
        PrivacyService privacy = mock(PrivacyService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new PrivacyController(privacy)).build();
        when(privacy.getConsent()).thenReturn(Map.of("policyVersion", "2026-10-07"));
        mvc.perform(get("/api/memory/consent")).andExpect(status().isOk()).andExpect(jsonPath("$.data.policyVersion").value("2026-10-07"));
        mvc.perform(get("/api/memory/policy")).andExpect(status().isOk());
        mvc.perform(get("/api/memory/crisis-resources")).andExpect(status().isOk());
        mvc.perform(get("/api/memory/access-logs")).andExpect(status().isOk());
        mvc.perform(get("/api/memory/admin-access-logs")).andExpect(status().isOk());
        mvc.perform(delete("/api/memory/sessions")).andExpect(status().isOk());
        mvc.perform(delete("/api/memory/diaries")).andExpect(status().isOk());
        mvc.perform(delete("/api/memory/diaries/7")).andExpect(status().isOk());
        mvc.perform(delete("/api/memory/account")).andExpect(status().isOk());
        verify(privacy).deleteSessions();
        verify(privacy).deleteDiaries();
        verify(privacy).deleteDiary(7L);
        verify(privacy).deleteAccount();
    }

    @Test
    void anEmptyConsentRequestRetainsTheOriginalWithdrawalBehavior() throws Exception {
        PrivacyService privacy = mock(PrivacyService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new PrivacyController(privacy)).build();
        mvc.perform(post("/api/memory/consent")).andExpect(status().isOk());
        verify(privacy).saveConsent(any(), eq(false), isNull());
    }
}
