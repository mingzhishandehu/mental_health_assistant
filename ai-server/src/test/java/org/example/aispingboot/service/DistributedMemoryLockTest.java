package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;

class DistributedMemoryLockTest {
    @Test
    void optionalRedisAndAcquisitionFailureHaveExplicitSemantics() {
        DistributedMemoryLock disabled = new DistributedMemoryLock(new MockEnvironment());
        try {
            AtomicBoolean ran = new AtomicBoolean();
            disabled.withUserLock(1, () -> { disabled.assertHeld(); ran.set(true); });
            assertFalse(disabled.configured());
            assertTrue(ran.get());
        } finally { disabled.close(); }
        Store store = new Store();
        store.unavailable = true;
        DistributedMemoryLock enabled = new DistributedMemoryLock(store, 900, 50, 5);
        try {
            AtomicBoolean ran = new AtomicBoolean();
            assertThrows(BusinessException.class, () -> enabled.withUserLock(1, () -> ran.set(true)));
            assertFalse(ran.get());
        } finally { enabled.close(); }
    }

    @Test
    void contentionNeverRunsUnlockedAndDifferentUsersCanProceed() {
        Store store = new Store();
        store.acquire("memory:write:lock:1", "other-worker", 10_000);
        DistributedMemoryLock lock = new DistributedMemoryLock(store, 900, 50, 5);
        try {
            AtomicBoolean ran = new AtomicBoolean();
            assertThrows(BusinessException.class, () -> lock.withUserLock(1, () -> ran.set(true)));
            assertFalse(ran.get());
            lock.withUserLock(2, () -> ran.set(true));
            assertTrue(ran.get());
            assertEquals("other-worker", store.token("memory:write:lock:1"));
        } finally { lock.close(); }
    }

    @Test
    void watchdogRenewsLongTasksAndExceptionsReleaseTheLease() {
        Store store = new Store();
        DistributedMemoryLock lock = new DistributedMemoryLock(store, 600, 100, 5);
        try {
            lock.withUserLock(1, () -> {
                try { Thread.sleep(1100); }
                catch (InterruptedException interrupted) { throw new IllegalStateException(interrupted); }
                lock.assertHeld();
                assertNotNull(store.token("memory:write:lock:1"));
            });
            assertNull(store.token("memory:write:lock:1"));
            assertThrows(IllegalStateException.class, () -> lock.withUserLock(1, () -> { throw new IllegalStateException("action failed"); }));
            lock.withUserLock(1, lock::assertHeld);
            assertNull(store.token("memory:write:lock:1"));
        } finally { lock.close(); }
    }

    @Test
    void ownershipLossBeforeCommitRollsBackAndCannotReleaseSuccessorLock() {
        Store store = new Store();
        DistributedMemoryLock lock = new DistributedMemoryLock(store, 900, 50, 5);
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
        JdbcTemplate jdbc = new JdbcTemplate(source);
        jdbc.execute("CREATE TABLE events(id INT)");
        TransactionTemplate transaction = new TransactionTemplate(new DataSourceTransactionManager(source));
        try {
            assertThrows(BusinessException.class, () -> lock.withUserLock(1, () -> transaction.executeWithoutResult(status -> {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void beforeCommit(boolean readOnly) { lock.assertHeld(); }
                });
                jdbc.update("INSERT INTO events VALUES(1)");
                store.steal("memory:write:lock:1", "successor");
            })));
            assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM events", Integer.class));
            assertEquals("successor", store.token("memory:write:lock:1"));
        } finally { lock.close(); }
    }

    /** Controllable Redis lease boundary; tests drive loss and outages without an external server. */
    private static final class Store implements DistributedMemoryLock.LeaseStore {
        final Map<String, Entry> entries = new HashMap<>();
        volatile boolean unavailable;
        @Override public synchronized boolean acquire(String key, String token, long ttlMillis) {
            check();
            if (token(key) != null) return false;
            entries.put(key, new Entry(token, System.nanoTime() + ttlMillis * 1_000_000));
            return true;
        }
        @Override public synchronized boolean renew(String key, String token, long ttlMillis) {
            check();
            if (!token.equals(token(key))) return false;
            entries.put(key, new Entry(token, System.nanoTime() + ttlMillis * 1_000_000));
            return true;
        }
        @Override public synchronized boolean release(String key, String token) {
            check();
            if (!token.equals(token(key))) return false;
            entries.remove(key);
            return true;
        }
        synchronized String token(String key) {
            Entry entry = entries.get(key);
            if (entry == null || entry.expiresAt < System.nanoTime()) { entries.remove(key); return null; }
            return entry.token;
        }
        synchronized void steal(String key, String token) { entries.put(key, new Entry(token, System.nanoTime() + 10_000_000_000L)); }
        void check() { if (unavailable) throw new IllegalStateException("Redis unavailable"); }
        record Entry(String token, long expiresAt) { }
    }
}
