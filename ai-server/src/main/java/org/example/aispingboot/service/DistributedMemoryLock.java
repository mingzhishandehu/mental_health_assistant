package org.example.aispingboot.service;

import io.lettuce.core.ClientOptions;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.ScriptOutputType;
import io.lettuce.core.SetArgs;
import io.lettuce.core.SocketOptions;
import io.lettuce.core.TimeoutOptions;
import io.lettuce.core.api.StatefulRedisConnection;
import jakarta.annotation.PreDestroy;
import org.example.aispingboot.exception.BusinessException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Optional Redis lease around the existing per-user database transaction lock. */
@Service
public class DistributedMemoryLock {
    private static final Logger log = LoggerFactory.getLogger(DistributedMemoryLock.class);
    private static final String RENEW = "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('pexpire',KEYS[1],ARGV[2]) else return 0 end";
    private static final String RELEASE = "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end";
    private final LeaseStore store;
    private final long ttlMillis;
    private final long waitMillis;
    private final long pollMillis;
    private final ScheduledExecutorService watchdog = Executors.newScheduledThreadPool(2, runnable -> {
        Thread thread = new Thread(runnable, "memory-lock-renewal");
        thread.setDaemon(true);
        return thread;
    });
    private final ThreadLocal<Lease> active = new ThreadLocal<>();

    @Autowired
    public DistributedMemoryLock(Environment environment) {
        String url = environment.getProperty("REDIS_URL", "").trim();
        this.store = url.isEmpty() ? null : new RedisLeaseStore(url);
        this.ttlMillis = 120_000;
        this.waitMillis = 60_000;
        this.pollMillis = 250;
    }

    DistributedMemoryLock(LeaseStore store, long ttlMillis, long waitMillis, long pollMillis) {
        this.store = store;
        this.ttlMillis = ttlMillis;
        this.waitMillis = waitMillis;
        this.pollMillis = pollMillis;
    }

    DistributedMemoryLock(String redisUrl, long ttlMillis, long waitMillis, long pollMillis) {
        this(new RedisLeaseStore(redisUrl), ttlMillis, waitMillis, pollMillis);
    }

    public boolean configured() { return store != null; }

    public void withUserLock(long userId, Runnable action) {
        if (store == null) { action.run(); return; }
        Lease previous = active.get();
        String key = "memory:write:lock:" + userId;
        if (previous != null && previous.key.equals(key)) {
            assertHeld();
            action.run();
            return;
        }
        Lease lease = acquire(key);
        active.set(lease);
        ScheduledFuture<?> renewal = watchdog.scheduleWithFixedDelay(() -> {
            try { renew(lease); }
            catch (RuntimeException unavailable) { lease.lost.set(true); }
        }, Math.max(1, ttlMillis / 3), Math.max(1, ttlMillis / 3), TimeUnit.MILLISECONDS);
        try {
            action.run();
            assertHeld();
        } finally {
            renewal.cancel(false);
            if (previous == null) active.remove(); else active.set(previous);
            try { store.release(lease.key, lease.token); }
            catch (RuntimeException unavailable) {
                // The token expires by itself. A failed release never deletes another holder's lock.
                log.warn("Redis memory lock release unavailable; waiting for lease expiry");
            }
        }
    }

    /** Invoke from the memory transaction's beforeCommit hook so a lost lease rolls back all writes. */
    public void assertHeld() {
        if (store == null) return;
        Lease lease = active.get();
        if (lease == null) throw unavailable();
        renew(lease);
    }

    private Lease acquire(String key) {
        Lease lease = new Lease(key, UUID.randomUUID().toString());
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(waitMillis);
        do {
            if (Thread.currentThread().isInterrupted()) throw unavailable();
            long requestedAt = System.nanoTime();
            try {
                if (store.acquire(key, lease.token, ttlMillis)) {
                    lease.expiresAt = requestedAt + TimeUnit.MILLISECONDS.toNanos(ttlMillis);
                    if (System.nanoTime() >= lease.expiresAt) throw unavailable();
                    return lease;
                }
            } catch (RuntimeException unavailable) {
                // Redis configured but unreachable/invalid: never silently execute without the lock.
                throw unavailable();
            }
            long remaining = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
            if (remaining <= 0) break;
            try { Thread.sleep(Math.min(pollMillis, remaining)); }
            catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); throw unavailable(); }
        } while (System.nanoTime() < deadline);
        throw new BusinessException("409", "记忆正在处理中，请稍后重试");
    }

    private void renew(Lease lease) {
        synchronized (lease) {
            if (lease.lost.get() || Thread.currentThread().isInterrupted() || System.nanoTime() >= lease.expiresAt) {
                lease.lost.set(true);
                throw unavailable();
            }
            long requestedAt = System.nanoTime();
            try {
                if (!store.renew(lease.key, lease.token, ttlMillis)) throw unavailable();
                lease.expiresAt = requestedAt + TimeUnit.MILLISECONDS.toNanos(ttlMillis);
                if (System.nanoTime() >= lease.expiresAt) throw unavailable();
            } catch (RuntimeException failure) {
                lease.lost.set(true);
                throw unavailable();
            }
        }
    }

    private static BusinessException unavailable() {
        return new BusinessException("503", "记忆写入锁暂不可用，本次操作已取消，请稍后重试");
    }

    @PreDestroy
    void close() {
        watchdog.shutdownNow();
        if (store != null) store.close();
    }

    interface LeaseStore {
        boolean acquire(String key, String token, long ttlMillis);
        boolean renew(String key, String token, long ttlMillis);
        boolean release(String key, String token);
        default void close() { }
    }

    private static final class Lease {
        final String key;
        final String token;
        final AtomicBoolean lost = new AtomicBoolean();
        volatile long expiresAt;
        Lease(String key, String token) { this.key = key; this.token = token; }
    }

    private static final class RedisLeaseStore implements LeaseStore {
        private final String url;
        private RedisClient client;
        private StatefulRedisConnection<String, String> connection;
        RedisLeaseStore(String url) { this.url = url; }

        private synchronized StatefulRedisConnection<String, String> connection() {
            if (connection != null && connection.isOpen()) return connection;
            if (client == null) {
                RedisURI uri = RedisURI.create(url);
                uri.setTimeout(Duration.ofSeconds(2));
                client = RedisClient.create(uri);
                client.setOptions(ClientOptions.builder().autoReconnect(true)
                        .disconnectedBehavior(ClientOptions.DisconnectedBehavior.REJECT_COMMANDS)
                        .requestQueueSize(128)
                        .socketOptions(SocketOptions.builder().connectTimeout(Duration.ofSeconds(2)).build())
                        .timeoutOptions(TimeoutOptions.enabled(Duration.ofSeconds(2))).build());
            }
            connection = client.connect();
            return connection;
        }

        @Override public boolean acquire(String key, String token, long ttlMillis) {
            return "OK".equals(connection().sync().set(key, token, SetArgs.Builder.nx().px(ttlMillis)));
        }
        @Override public boolean renew(String key, String token, long ttlMillis) {
            Long result = connection().sync().eval(RENEW, ScriptOutputType.INTEGER, new String[]{key}, token, Long.toString(ttlMillis));
            return Long.valueOf(1).equals(result);
        }
        @Override public boolean release(String key, String token) {
            Long result = connection().sync().eval(RELEASE, ScriptOutputType.INTEGER, new String[]{key}, token);
            return Long.valueOf(1).equals(result);
        }
        @Override public synchronized void close() {
            if (connection != null) connection.close();
            if (client != null) client.shutdown(Duration.ZERO, Duration.ofSeconds(2));
        }
    }
}
