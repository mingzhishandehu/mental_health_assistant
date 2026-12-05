package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.context.ApplicationEventPublisher;
import org.example.aispingboot.event.UserSessionsErased;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PrivacyServiceTest {
    private JdbcTemplate jdbc;
    private MemoryService memories;
    private PrivacyService privacy;
    private ApplicationEventPublisher events;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        memories = mock(MemoryService.class);
        events = mock(ApplicationEventPublisher.class);
        privacy = new PrivacyService(jdbc, memories, events);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(42L, null,
                List.of(new SimpleGrantedAuthority("ROLE_1"))));
        doAnswer(invocation -> { invocation.<Runnable>getArgument(1).run(); return null; })
                .when(memories).withUserLock(anyLong(), any(Runnable.class));
    }

    @AfterEach
    void tearDown() { SecurityContextHolder.clearContext(); }

    @Test
    void deletingMemoryInvalidatesQueuedWritesAndRestrictsDeletionToItsOwner() {
        privacy.deleteMemory(7L);
        var ordered = inOrder(memories, jdbc);
        ordered.verify(memories).invalidatePending(42L);
        ordered.verify(memories).withUserLock(eq(42L), any(Runnable.class));
        ordered.verify(jdbc).update("DELETE FROM user_memory WHERE id=? AND user_id=?", 7L, 42L);
        assertThrows(BusinessException.class, () -> privacy.deleteMemory(-1));
    }

    @Test
    void withdrawingConsentOnlyChangesCurrentUsersActiveConsent() {
        assertEquals(false, privacy.saveConsent(new MockHttpServletRequest(), false, null).get("accepted"));
        verify(jdbc).update("UPDATE user_privacy_consent SET withdrawn_at=NOW() WHERE user_id=? AND withdrawn_at IS NULL", 42L);
    }

    @Test
    void deletingSessionsAlsoDeletesTheirCrisisSnapshots() {
        privacy.deleteSessions();
        verify(memories).invalidatePending(42L);
        verify(memories).withUserLock(eq(42L), any(Runnable.class));
        verify(jdbc).update("DELETE FROM crisis_alert WHERE user_id=? AND session_id IS NOT NULL", 42L);
        verify(jdbc).update("DELETE FROM consultation_session WHERE user_id=?", 42L);
        verify(events).publishEvent(argThat((Object event) -> event instanceof UserSessionsErased erased && erased.userId() == 42L));
    }

    @Test
    void ordinaryUsersCannotReadGlobalAuditHistory() {
        assertThrows(BusinessException.class, () -> privacy.listAdminAccessLogs());
        verifyNoInteractions(jdbc);
    }

    @Test
    void consentingAfterAccountDeletionIsRejectedWithoutRecreatingConsent() {
        when(jdbc.update(contains("INSERT INTO user_privacy_consent"), any(Object[].class))).thenReturn(0);
        BusinessException error = assertThrows(BusinessException.class,
                () -> privacy.saveConsent(new MockHttpServletRequest(), true, "2026-10-07"));
        assertEquals("401", error.getCode());
        verify(jdbc).update(contains("FROM `user` WHERE id=? AND status=1"), eq("2026-10-07"), any(), any(), eq(42L));
    }

    @Test
    void acceptedPolicyVersionsAreTruncatedButWithdrawalPreservesTheSuppliedVersion() {
        when(jdbc.update(contains("INSERT INTO user_privacy_consent"), any(Object[].class))).thenReturn(1);
        String supplied = "v".repeat(40);
        assertEquals("v".repeat(32), privacy.saveConsent(new MockHttpServletRequest(), true, supplied).get("policyVersion"));
        assertEquals(supplied, privacy.saveConsent(new MockHttpServletRequest(), false, supplied).get("policyVersion"));
    }

    @Test
    void deletedTargetOrAdministratorCannotLeaveANewAuditRecord() {
        when(jdbc.update(contains("INSERT INTO admin_access_log"), any(Object[].class))).thenReturn(0);
        assertThrows(BusinessException.class, () -> privacy.recordAdminAccess(7L, 99L, "session", 123L, "read", "127.0.0.1", "test"));
        verify(jdbc).update(contains("a.user_type=2 AND a.status=1 WHERE u.id=?"),
                eq("session"), eq(123L), eq("read"), eq("127.0.0.1"), eq("test"), eq(7L), eq(99L));
    }

    @Test
    void accountDeletionClearsHistoricalOrphanAlertsAndBothSidesOfAuditRecords() {
        privacy.deleteAccount();
        var ordered = inOrder(memories, jdbc);
        ordered.verify(memories).invalidatePending(42L);
        ordered.verify(memories).withUserLock(eq(42L), any(Runnable.class));
        ordered.verify(jdbc).queryForList("SELECT id FROM `user` WHERE id=? FOR UPDATE", 42L);
        verify(jdbc).update("DELETE FROM crisis_alert WHERE user_id=? AND session_id IS NULL", 42L);
        verify(jdbc).update("DELETE FROM user_memory WHERE user_id=?", 42L);
        verify(jdbc).update("DELETE FROM user_privacy_consent WHERE user_id=?", 42L);
        verify(jdbc).update("DELETE FROM admin_contact_view_log WHERE target_user_id=? OR admin_id=?", 42L, 42L);
        verify(jdbc).update("DELETE FROM admin_access_log WHERE target_user_id=? OR admin_id=?", 42L, 42L);
        verify(jdbc).update("DELETE FROM `user` WHERE id=?", 42L);
    }

    @Test
    void auditFailureStopsContactReadsBeforeAnyFullContactDataIsFetched() {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(42L, null,
                List.of(new SimpleGrantedAuthority("ROLE_2"))));
        PrivacyService failingPrivacy = mock(PrivacyService.class);
        when(jdbc.queryForList("SELECT session_id AS sessionId,user_id AS userId FROM crisis_alert WHERE id=?", 7L))
                .thenReturn(List.of(java.util.Map.of("sessionId", 123L, "userId", 99L)));
        MockHttpServletRequest request = new MockHttpServletRequest();
        doThrow(new IllegalStateException("audit unavailable")).when(failingPrivacy)
                .recordAdminAccess(request, 99L, "crisis_contact", 7L, "read");
        CrisisService crisis = new CrisisService(jdbc, failingPrivacy, mock(AiGateway.class));
        try {
            assertThrows(IllegalStateException.class, () -> crisis.getUserContact(7L, request));
            verify(jdbc, never()).queryForList(contains("SELECT username,nickname,phone,email"), anyLong());
        } finally { crisis.close(); }
    }
}
