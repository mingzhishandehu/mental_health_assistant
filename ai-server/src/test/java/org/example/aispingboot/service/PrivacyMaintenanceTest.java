package org.example.aispingboot.service;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PrivacyMaintenanceTest {
    @Test
    void startupAndIntervalsMatchTheOriginalTasksAndOneFailureDoesNotStopLaterRuns() {
        PrivacyService privacy = mock(PrivacyService.class);
        CrisisService crisis = mock(CrisisService.class);
        ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);
        PrivacyMaintenance maintenance = new PrivacyMaintenance(privacy, crisis, scheduler);
        verifyNoInteractions(scheduler);
        maintenance.start();
        maintenance.start();
        ArgumentCaptor<Runnable> purge = ArgumentCaptor.forClass(Runnable.class);
        ArgumentCaptor<Runnable> escalation = ArgumentCaptor.forClass(Runnable.class);
        verify(scheduler).scheduleAtFixedRate(purge.capture(), eq(0L), eq(86_400_000L), eq(TimeUnit.MILLISECONDS));
        verify(scheduler).scheduleAtFixedRate(escalation.capture(), eq(10_000L), eq(300_000L), eq(TimeUnit.MILLISECONDS));
        doThrow(new IllegalStateException("temporary failure")).doNothing().when(privacy).purgeExpiredData();
        assertDoesNotThrow(purge.getValue()::run);
        assertDoesNotThrow(purge.getValue()::run);
        when(crisis.escalateOverdueAlerts()).thenThrow(new IllegalStateException("temporary failure")).thenReturn(1);
        assertDoesNotThrow(escalation.getValue()::run);
        assertDoesNotThrow(escalation.getValue()::run);
        verify(privacy, times(2)).purgeExpiredData();
        verify(crisis, times(2)).escalateOverdueAlerts();
        maintenance.close();
        verify(scheduler).shutdownNow();
    }
}
