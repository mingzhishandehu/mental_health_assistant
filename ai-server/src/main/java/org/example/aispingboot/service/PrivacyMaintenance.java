package org.example.aispingboot.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

@Component
public class PrivacyMaintenance {
    private static final Logger log = LoggerFactory.getLogger(PrivacyMaintenance.class);
    private final PrivacyService privacy;
    private final CrisisService crisis;
    private final ScheduledExecutorService scheduler;
    private final AtomicBoolean started = new AtomicBoolean();

    @Autowired
    public PrivacyMaintenance(PrivacyService privacy, CrisisService crisis) {
        this(privacy, crisis, Executors.newScheduledThreadPool(2, task -> {
            Thread thread = new Thread(task, "privacy-maintenance");
            thread.setDaemon(true);
            return thread;
        }));
    }

    PrivacyMaintenance(PrivacyService privacy, CrisisService crisis, ScheduledExecutorService scheduler) {
        this.privacy = privacy; this.crisis = crisis; this.scheduler = scheduler;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        if (!started.compareAndSet(false, true)) return;
        scheduler.scheduleAtFixedRate(this::purgeExpiredData, 0, 86_400_000, TimeUnit.MILLISECONDS);
        scheduler.scheduleAtFixedRate(this::escalateAlerts, 10_000, 300_000, TimeUnit.MILLISECONDS);
    }

    public void purgeExpiredData() {
        try { privacy.purgeExpiredData(); }
        catch (Exception exception) { log.warn("过期数据清理暂未完成，error={}", exception.getClass().getSimpleName()); }
    }

    public void escalateAlerts() {
        try { crisis.escalateOverdueAlerts(); }
        catch (Exception exception) { log.warn("危机预警超时扫描暂未完成，error={}", exception.getClass().getSimpleName()); }
    }

    @PreDestroy
    public void close() { scheduler.shutdownNow(); }
}
