package org.example.aispingboot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.example.aispingboot.exception.BusinessException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class KnowledgeDocumentServiceTest {
    @TempDir Path directory;
    JdbcTemplate jdbc;
    TrackingRagService rag;
    KnowledgeDocumentService documents;
    MockEnvironment environment;
    HttpServer server;
    ExecutorService serverWorkers;
    final CountDownLatch embeddingStarted = new CountDownLatch(1);
    volatile CountDownLatch embeddingGate;
    final AtomicInteger embeddingRequests = new AtomicInteger();

    @BeforeEach
    void setup() {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(source);
        jdbc.execute("CREATE TABLE knowledge_document(id BIGINT AUTO_INCREMENT PRIMARY KEY,title VARCHAR(200),original_name VARCHAR(255),stored_path VARCHAR(500),mime_type VARCHAR(100),file_size BIGINT,file_hash VARCHAR(64) UNIQUE,text_length INT DEFAULT 0,status INT,error_message VARCHAR(500),uploaded_by BIGINT,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
        jdbc.execute("CREATE TABLE rag_chunk(chunk_key VARCHAR(64) UNIQUE,source_type VARCHAR(16),document_id BIGINT,chunk_index INT,document_title VARCHAR(200),content VARCHAR(10000),content_hash VARCHAR(64),embedding VARCHAR(1000),embedding_model VARCHAR(64))");
        jdbc.execute("CREATE TABLE `user`(id BIGINT PRIMARY KEY,nickname VARCHAR(100))");
        jdbc.update("INSERT INTO `user` VALUES(7,'管理员')");
        var transaction = new TransactionTemplate(new DataSourceTransactionManager(source));
        environment = new MockEnvironment();
        rag = new TrackingRagService(jdbc, transaction, environment);
        documents = new KnowledgeDocumentService(jdbc, transaction, rag, new KnowledgeFileParser(), directory.toString());
        login(true);
    }

    @AfterEach
    void cleanup() {
        if (embeddingGate != null) embeddingGate.countDown();
        rag.shutdown();
        if (server != null) server.stop(0);
        if (serverWorkers != null) serverWorkers.shutdownNow();
        SecurityContextHolder.clearContext();
    }

    @Test
    void failedIndexIsVisibleDeduplicatedAndDeleteKeepsOtherSources() throws Exception {
        var file = new MockMultipartFile("file", "睡眠指南.txt", "text/plain", "睡前减少屏幕使用，放慢呼吸，给自己一点放松的时间。".getBytes(StandardCharsets.UTF_8));
        Map<String, Object> uploaded = documents.upload(file);
        long id = ((Number) uploaded.get("id")).longValue();
        awaitStatus(id, 2);
        assertTrue(jdbc.queryForObject("SELECT error_message FROM knowledge_document WHERE id=?", String.class, id).contains("EMBEDDING_API_KEY"));
        Map<String, Object> duplicate = documents.upload(file);
        assertEquals(true, duplicate.get("duplicated"));
        assertEquals(id, ((Number) duplicate.get("id")).longValue());
        try (var files = Files.list(directory.resolve("knowledge"))) { assertEquals(1, files.count()); }
        jdbc.update("INSERT INTO rag_chunk(chunk_key,source_type,document_id) VALUES('article-test','article',?),('document-test','document',?)", id, id);
        documents.delete(id);
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM knowledge_document", Integer.class));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk WHERE source_type='article'", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk WHERE source_type='document'", Integer.class));
        try (var files = Files.list(directory.resolve("knowledge"))) { assertEquals(0, files.count()); }
    }

    @Test
    void rejectsNonAdminBeforeSavingFileAndPreventsStoredPathTraversal() throws Exception {
        login(false);
        var file = new MockMultipartFile("file", "guide.txt", "text/plain", "A sufficiently long knowledge document.".getBytes(StandardCharsets.UTF_8));
        assertThrows(BusinessException.class, () -> documents.upload(file));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM knowledge_document", Integer.class));
        assertFalse(Files.exists(directory.resolve("knowledge")));
        login(true);
        Files.createDirectories(directory.resolve("knowledge"));
        jdbc.update("INSERT INTO knowledge_document(title,original_name,stored_path,file_hash,status,uploaded_by) VALUES('invalid','private.txt','../private.txt','invalid-hash',0,7)");
        long id = jdbc.queryForObject("SELECT id FROM knowledge_document", Long.class);
        documents.reindex(id);
        awaitStatus(id, 2);
        assertEquals("文档路径无效", jdbc.queryForObject("SELECT error_message FROM knowledge_document WHERE id=?", String.class, id));
    }

    @Test
    void uploadIndexesAndListsTheDocumentThenReindexReusesItsVectors() throws Exception {
        enableEmbeddings();
        var file = textFile("睡眠指南.txt", "睡前减少屏幕使用，放慢呼吸，给自己一点放松的时间。");
        var uploaded = documents.upload(file);
        long id = ((Number) uploaded.get("id")).longValue();
        assertEquals(0, uploaded.get("status"));
        awaitStatus(id, 1);
        awaitCompleted(1);
        assertEquals(1, embeddingRequests.get());
        var item = documents.list().get(0);
        assertEquals("睡眠指南", item.get("title"));
        assertEquals("睡眠指南.txt", item.get("originalName"));
        assertEquals("管理员", item.get("uploadedByName"));
        assertEquals(1, ((Number) item.get("chunkCount")).intValue());
        assertTrue(((Number) item.get("textLength")).intValue() > 10);
        assertNull(item.get("errorMessage"));
        documents.reindex(id);
        awaitCompleted(2);
        awaitStatus(id, 1);
        assertEquals(1, embeddingRequests.get());
        assertEquals(true, documents.upload(file).get("duplicated"));
        assertEquals(2, rag.completed.get());
    }

    @Test
    void failedDocumentCanBeReindexedAfterConfigurationIsFixed() throws Exception {
        var uploaded = documents.upload(textFile("恢复.txt", "这是等待恢复的知识文档，包含足够多的正文用于重新生成索引。"));
        long id = ((Number) uploaded.get("id")).longValue();
        awaitStatus(id, 2);
        awaitCompleted(1);
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
        enableEmbeddings();
        documents.reindex(id);
        awaitStatus(id, 1);
        awaitCompleted(2);
        assertNull(jdbc.queryForObject("SELECT error_message FROM knowledge_document WHERE id=?", String.class, id));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
    }

    @Test
    void deleteDuringEncodingCannotRestoreChunksRecordOrDiskFile() throws Exception {
        enableEmbeddings();
        embeddingGate = new CountDownLatch(1);
        long id = ((Number) documents.upload(textFile("删除.txt", "编码期间这份文档会被管理员删除，不应在异步任务结束之后重新出现。")).get("id")).longValue();
        assertTrue(embeddingStarted.await(2, TimeUnit.SECONDS));
        documents.delete(id);
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM knowledge_document", Integer.class));
        embeddingGate.countDown();
        awaitCompleted(1);
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM knowledge_document", Integer.class));
        try (var files = Files.list(directory.resolve("knowledge"))) { assertEquals(0, files.count()); }
    }

    @Test
    void concurrentReindexRequestsSerializeAndReuseTheFirstResult() throws Exception {
        enableEmbeddings();
        embeddingGate = new CountDownLatch(1);
        long id = ((Number) documents.upload(textFile("并发.txt", "同时重新索引应当得到一致的文档状态和单份有效的知识片段。")).get("id")).longValue();
        assertTrue(embeddingStarted.await(2, TimeUnit.SECONDS));
        documents.reindex(id);
        embeddingGate.countDown();
        awaitCompleted(2);
        awaitStatus(id, 1);
        assertEquals(1, embeddingRequests.get());
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
    }

    @Test
    void concurrentDuplicateUploadsKeepOneRecordAndOneFile() throws Exception {
        enableEmbeddings();
        embeddingGate = new CountDownLatch(1);
        ExecutorService uploaders = Executors.newFixedThreadPool(2);
        var start = new java.util.concurrent.CyclicBarrier(2);
        try {
            var task = (java.util.concurrent.Callable<Map<String, Object>>) () -> {
                login(true);
                try {
                    start.await(2, TimeUnit.SECONDS);
                    return documents.upload(textFile("相同.txt", "同一份文档并发重复上传时，只保留一个记录和一份磁盘文件。"));
                } finally { SecurityContextHolder.clearContext(); }
            };
            var first = uploaders.submit(task);
            var second = uploaders.submit(task);
            Map<String, Object> one = first.get(3, TimeUnit.SECONDS);
            Map<String, Object> two = second.get(3, TimeUnit.SECONDS);
            assertEquals(((Number) one.get("id")).longValue(), ((Number) two.get("id")).longValue());
            assertNotEquals(one.get("duplicated"), two.get("duplicated"));
            assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM knowledge_document", Integer.class));
            try (var files = Files.list(directory.resolve("knowledge"))) { assertEquals(1, files.count()); }
        } finally {
            embeddingGate.countDown();
            uploaders.shutdownNow();
        }
        awaitCompleted(1);
    }

    @Test
    void rejectsMissingUnsupportedAndOversizedFilesAndPreservesLongFilenameMetadata() throws Exception {
        assertThrows(BusinessException.class, () -> documents.upload(null));
        assertThrows(BusinessException.class, () -> documents.upload(textFile("bad.doc", "不支持的旧版文档格式。")));
        var oversized = new MockMultipartFile("file", "big.txt", "text/plain", new byte[]{1}) {
            @Override public long getSize() { return 20L * 1024 * 1024 + 1; }
        };
        assertThrows(BusinessException.class, () -> documents.upload(oversized));
        assertFalse(Files.exists(directory.resolve("knowledge")));
        enableEmbeddings();
        String name = "名".repeat(260) + ".txt";
        long id = ((Number) documents.upload(textFile(name, "很长的文件名只影响元数据展示，不应该阻止正常的知识内容上传。")).get("id")).longValue();
        awaitStatus(id, 1);
        String storedName = jdbc.queryForObject("SELECT original_name FROM knowledge_document WHERE id=?", String.class, id);
        assertEquals(255, storedName.length());
        assertTrue(storedName.endsWith(".txt"));
        assertEquals(200, jdbc.queryForObject("SELECT title FROM knowledge_document WHERE id=?", String.class, id).length());
    }

    @Test
    void documentManagementRequiresAdminAndMissingReindexHas404() {
        login(false);
        assertThrows(BusinessException.class, documents::list);
        assertThrows(BusinessException.class, () -> documents.reindex(1));
        assertThrows(BusinessException.class, () -> documents.delete(1));
        login(true);
        assertThrows(BusinessException.class, () -> documents.reindex(-1));
        assertThrows(BusinessException.class, () -> documents.reindex(999));
        assertDoesNotThrow(() -> documents.delete(999));
    }

    private MockMultipartFile textFile(String name, String content) {
        return new MockMultipartFile("file", name, "text/plain", content.getBytes(StandardCharsets.UTF_8));
    }

    private void enableEmbeddings() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        serverWorkers = Executors.newCachedThreadPool(runnable -> {
            Thread worker = new Thread(runnable, "document-test-http");
            worker.setDaemon(true);
            return worker;
        });
        server.setExecutor(serverWorkers);
        server.createContext("/embeddings", exchange -> {
            ObjectMapper mapper = new ObjectMapper();
            var input = mapper.readTree(exchange.getRequestBody()).path("input");
            embeddingRequests.incrementAndGet();
            embeddingStarted.countDown();
            try {
                if (embeddingGate != null && !embeddingGate.await(3, TimeUnit.SECONDS)) throw new java.io.IOException("Test embedding gate timed out");
                var data = new java.util.ArrayList<Map<String, Object>>();
                for (int i = 0; i < input.size(); i++) data.add(Map.of("index", i, "embedding", List.of(1, 0)));
                byte[] response = mapper.writeValueAsBytes(Map.of("data", data));
                exchange.sendResponseHeaders(200, response.length);
                exchange.getResponseBody().write(response);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } finally { exchange.close(); }
        });
        server.start();
        environment.withProperty("EMBEDDING_API_KEY", "test-key")
                .withProperty("EMBEDDING_BASE_URL", "http://127.0.0.1:" + server.getAddress().getPort());
    }

    private void awaitCompleted(int count) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (rag.completed.get() >= count) return;
            Thread.sleep(10);
        }
        fail("Document indexing tasks did not complete: " + count);
    }

    private static class TrackingRagService extends RagService {
        final AtomicInteger completed = new AtomicInteger();
        TrackingRagService(JdbcTemplate jdbc, TransactionTemplate transaction, MockEnvironment environment) {
            super(jdbc, new ObjectMapper(), transaction, environment);
        }
        @Override public void runIndexing(Runnable task) {
            super.runIndexing(() -> { try { task.run(); } finally { completed.incrementAndGet(); } });
        }
    }

    private void login(boolean admin) {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(7L, null,
                List.of(new SimpleGrantedAuthority(admin ? "ROLE_2" : "ROLE_1"))));
    }

    private void awaitStatus(long id, int status) throws Exception {
        long deadline = System.nanoTime() + 3_000_000_000L;
        while (System.nanoTime() < deadline) {
            Integer current = jdbc.queryForObject("SELECT status FROM knowledge_document WHERE id=?", Integer.class, id);
            if (current != null && current == status) return;
            Thread.sleep(10);
        }
        fail("Document did not reach expected status " + status);
    }
}
