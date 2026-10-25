package org.example.aispingboot.service;

import io.lettuce.core.RedisClient;
import io.lettuce.core.SetArgs;
import org.example.aispingboot.exception.BusinessException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "JAVA_TEST_REDIS_URL", matches = "redis://127\\.0\\.0\\.1:16379(?:/\\d+)?")
class RedisMemoryIntegrationTest {
    private final String url = System.getenv("JAVA_TEST_REDIS_URL");

    @Test void independentInstancesSerializeSameUserAndAllowDifferentUsers() throws Exception {
        long user = Math.abs(UUID.randomUUID().getMostSignificantBits());
        var first = new DistributedMemoryLock(url, 1200, 5000, 10);
        var second = new DistributedMemoryLock(url, 1200, 5000, 10);
        var executor = Executors.newFixedThreadPool(2);
        AtomicInteger active = new AtomicInteger(), maximum = new AtomicInteger();
        CountDownLatch entered = new CountDownLatch(1);
        try {
            Future<?> one = executor.submit(() -> first.withUserLock(user, () -> {
                maximum.accumulateAndGet(active.incrementAndGet(), Math::max);
                entered.countDown(); pause(1600); first.assertHeld(); active.decrementAndGet();
            }));
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            Future<?> two = executor.submit(() -> second.withUserLock(user, () -> {
                maximum.accumulateAndGet(active.incrementAndGet(), Math::max); active.decrementAndGet();
            }));
            one.get(10, TimeUnit.SECONDS); two.get(10, TimeUnit.SECONDS);
            assertEquals(1, maximum.get());
            CyclicBarrier barrier = new CyclicBarrier(2);
            Future<?> left = executor.submit(() -> first.withUserLock(user, () -> cross(barrier)));
            Future<?> right = executor.submit(() -> second.withUserLock(user + 1, () -> cross(barrier)));
            left.get(10, TimeUnit.SECONDS); right.get(10, TimeUnit.SECONDS);
        } finally { executor.shutdownNow(); first.close(); second.close(); }
    }

    @Test void leaseLossRollsBackDatabaseAndDoesNotDeleteSuccessorToken() {
        long user = Math.abs(UUID.randomUUID().getMostSignificantBits());
        String key = "memory:write:lock:" + user;
        var lock = new DistributedMemoryLock(url, 1200, 1000, 10);
        RedisClient client = RedisClient.create(url);
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID(), "sa", "");
        // Keep a database connection open for the complete transaction assertion.
        source.setUrl(source.getUrl() + ";DB_CLOSE_DELAY=-1");
        JdbcTemplate jdbc = new JdbcTemplate(source);
        jdbc.execute("CREATE TABLE events(id INT)");
        var transaction = new TransactionTemplate(new DataSourceTransactionManager(source));
        try (var connection = client.connect()) {
            assertThrows(BusinessException.class, () -> lock.withUserLock(user, () -> transaction.executeWithoutResult(status -> {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void beforeCommit(boolean readOnly) { lock.assertHeld(); }
                });
                jdbc.update("INSERT INTO events VALUES(1)");
                connection.sync().set(key, "successor", SetArgs.Builder.px(5000));
            })));
            assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM events", Integer.class));
            assertEquals("successor", connection.sync().get(key));
            connection.sync().del(key);
            assertThrows(IllegalStateException.class, () -> lock.withUserLock(user, () -> { throw new IllegalStateException(); }));
            assertNull(connection.sync().get(key));
            lock.withUserLock(user, lock::assertHeld);
        } finally { lock.close(); client.shutdown(); }
    }

    @Test void unavailableRealRedisEndpointNeverRunsUnlocked() {
        var lock = new DistributedMemoryLock("redis://127.0.0.1:16380", 1200, 100, 10);
        try { assertThrows(BusinessException.class, () -> lock.withUserLock(1, () -> fail("must not execute"))); }
        finally { lock.close(); }
    }

    private static void pause(long milliseconds) { try { Thread.sleep(milliseconds); } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new RuntimeException(error); } }
    private static void cross(CyclicBarrier barrier) { try { barrier.await(4, TimeUnit.SECONDS); } catch (Exception error) { throw new RuntimeException(error); } }
}
