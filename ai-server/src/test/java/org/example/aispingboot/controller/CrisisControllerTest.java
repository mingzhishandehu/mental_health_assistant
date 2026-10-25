package org.example.aispingboot.controller;

import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.service.CrisisService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CrisisControllerTest {
    @AfterEach void clearUser() { SecurityContextHolder.clearContext(); }

    private void signIn(String role) {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(42L, null,
                List.of(new SimpleGrantedAuthority(role))));
    }

    @Test
    void temporaryDatabaseFailureKeepsPollingAndDeliversTheNextAlert() throws Exception {
        signIn("ROLE_2");
        CrisisService crisis = mock(CrisisService.class);
        ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);
        ScheduledFuture<?> future = mock(ScheduledFuture.class);
        SseEmitter emitter = mock(SseEmitter.class);
        CrisisController controller = spy(new CrisisController(crisis, scheduler));
        doReturn(emitter).when(controller).createEmitter();
        doReturn(future).when(scheduler).scheduleWithFixedDelay(any(Runnable.class), eq(0L), eq(3L), eq(TimeUnit.SECONDS));
        when(crisis.maxAlertId()).thenReturn(7L).thenThrow(new IllegalStateException("database offline")).thenReturn(8L);
        when(crisis.canMonitor(42L)).thenReturn(true);
        when(crisis.countPendingAlerts()).thenReturn(2L);
        controller.stream(new MockHttpServletResponse());
        ArgumentCaptor<Runnable> poll = ArgumentCaptor.forClass(Runnable.class);
        verify(scheduler).scheduleWithFixedDelay(poll.capture(), eq(0L), eq(3L), eq(TimeUnit.SECONDS));
        poll.getValue().run();
        verify(emitter, never()).complete();
        verify(future, never()).cancel(anyBoolean());
        poll.getValue().run();
        verify(emitter).send(any(SseEmitter.SseEventBuilder.class));
        verify(crisis).countPendingAlerts();
    }

    @Test
    void theStreamHasAThirtyMinuteLifetimeAndRevokedAdminsAreDisconnected() {
        signIn("ROLE_2");
        CrisisService crisis = mock(CrisisService.class);
        ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);
        ScheduledFuture<?> future = mock(ScheduledFuture.class);
        doReturn(future).when(scheduler).scheduleWithFixedDelay(any(Runnable.class), anyLong(), anyLong(), any());
        CrisisController controller = new CrisisController(crisis, scheduler);
        SseEmitter emitter = controller.stream(new MockHttpServletResponse());
        assertEquals(TimeUnit.MINUTES.toMillis(30), emitter.getTimeout());
        ArgumentCaptor<Runnable> poll = ArgumentCaptor.forClass(Runnable.class);
        verify(scheduler).scheduleWithFixedDelay(poll.capture(), eq(0L), eq(3L), eq(TimeUnit.SECONDS));
        poll.getValue().run();
        verify(future).cancel(false);
    }

    @Test
    void networkWriteFailureStopsPolling() throws Exception {
        signIn("ROLE_2");
        CrisisService crisis = mock(CrisisService.class);
        ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);
        ScheduledFuture<?> future = mock(ScheduledFuture.class);
        SseEmitter emitter = mock(SseEmitter.class);
        CrisisController controller = spy(new CrisisController(crisis, scheduler));
        doReturn(emitter).when(controller).createEmitter();
        doReturn(future).when(scheduler).scheduleWithFixedDelay(any(Runnable.class), anyLong(), anyLong(), any());
        when(crisis.canMonitor(42L)).thenReturn(true);
        doThrow(new IOException("connection closed")).when(emitter).send(any(SseEmitter.SseEventBuilder.class));
        controller.stream(new MockHttpServletResponse());
        ArgumentCaptor<Runnable> poll = ArgumentCaptor.forClass(Runnable.class);
        verify(scheduler).scheduleWithFixedDelay(poll.capture(), eq(0L), eq(3L), eq(TimeUnit.SECONDS));
        poll.getValue().run();
        verify(future).cancel(false);
        verify(emitter).complete();
    }

    @Test
    void ordinaryUsersCannotSubscribe() {
        signIn("ROLE_1");
        ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);
        assertThrows(BusinessException.class, () -> new CrisisController(mock(CrisisService.class), scheduler).stream(new MockHttpServletResponse()));
        verifyNoInteractions(scheduler);
    }
}
