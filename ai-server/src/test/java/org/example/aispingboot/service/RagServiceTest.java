package org.example.aispingboot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class RagServiceTest {
    JdbcTemplate jdbc;
    RagService rag;
    HttpServer server;
    ExecutorService serverWorkers;
    MockEnvironment environment;
    final ObjectMapper mapper = new ObjectMapper();
    final AtomicReference<String> rerankRequest = new AtomicReference<>("");
    final AtomicReference<String> embeddingRequest = new AtomicReference<>("");
    volatile boolean rerankFails;
    volatile long rewriteDelayMillis;
    final AtomicInteger rewriteRequests = new AtomicInteger();
    final AtomicInteger embeddingRequests = new AtomicInteger();
    final AtomicInteger embeddingFailures = new AtomicInteger();
    final List<Integer> embeddingBatchSizes = new CopyOnWriteArrayList<>();
    volatile int embeddingFailureStatus = 200;
    volatile String embeddingFailureBody = "{\"data\":[]}";
    volatile boolean reverseEmbeddingResults;
    volatile String rerankResponse;
    volatile String rewriteResponse = "独立检索问题";

    @BeforeEach
    void setup() throws Exception {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(source);
        jdbc.execute("CREATE TABLE knowledge_article(id BIGINT PRIMARY KEY,title VARCHAR(200),content VARCHAR(100000),status INT)");
        jdbc.execute("CREATE TABLE knowledge_document(id BIGINT PRIMARY KEY,status INT)");
        jdbc.execute("CREATE TABLE rag_chunk(chunk_key VARCHAR(64) UNIQUE, source_type VARCHAR(16), document_id BIGINT,chunk_index INT,document_title VARCHAR(200),content VARCHAR(100000),content_hash VARCHAR(64),embedding VARCHAR(2000),embedding_model VARCHAR(64))");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        serverWorkers = Executors.newCachedThreadPool(runnable -> {
            Thread thread = new Thread(runnable, "rag-test-http");
            thread.setDaemon(true);
            return thread;
        });
        server.setExecutor(serverWorkers);
        server.createContext("/embeddings", exchange -> {
            var input = mapper.readTree(exchange.getRequestBody()).path("input");
            embeddingRequests.incrementAndGet();
            embeddingBatchSizes.add(input.size());
            embeddingRequest.set(input.toString());
            if (embeddingFailures.getAndUpdate(value -> Math.max(0, value - 1)) > 0) {
                byte[] response = embeddingFailureBody.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(embeddingFailureStatus, response.length);
                exchange.getResponseBody().write(response);
                exchange.close();
                return;
            }
            StringBuilder data = new StringBuilder("{\"data\":[");
            for (int offset = 0; offset < input.size(); offset++) {
                int i = reverseEmbeddingResults ? input.size() - offset - 1 : offset;
                if (offset > 0) data.append(',');
                data.append("{\"index\":").append(i).append(",\"embedding\":[")
                        .append(reverseEmbeddingResults ? i + 1 : 1).append(",0]}");
            }
            byte[] response = data.append("]}").toString().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.createContext("/rerank", exchange -> {
            String request = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            rerankRequest.set(request);
            if (rerankFails) { exchange.sendResponseHeaders(503, -1); exchange.close(); return; }
            var docs = mapper.readTree(request).path("documents");
            StringBuilder json = new StringBuilder("{\"results\":[");
            for (int i = 0; i < docs.size(); i++) {
                if (i > 0) json.append(',');
                json.append("{\"index\":").append(i).append(",\"relevance_score\":0.9}");
            }
            byte[] response = (rerankResponse == null ? json.append("]}").toString() : rerankResponse).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.createContext("/chat/completions", exchange -> {
            rewriteRequests.incrementAndGet();
            exchange.getRequestBody().readAllBytes();
            try {
                Thread.sleep(rewriteDelayMillis);
                byte[] response = mapper.writeValueAsBytes(Map.of("choices", List.of(Map.of("message", Map.of("content", rewriteResponse)))));
                exchange.sendResponseHeaders(200, response.length);
                exchange.getResponseBody().write(response);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (java.io.IOException disconnected) {
                // The timeout regression test deliberately closes this request before the reply.
            } finally { exchange.close(); }
        });
        server.start();
        environment = new MockEnvironment().withProperty("EMBEDDING_API_KEY", "test-key")
                .withProperty("EMBEDDING_BASE_URL", "http://127.0.0.1:" + server.getAddress().getPort())
                .withProperty("EMBEDDING_MODEL", "test-model");
        rag = new RagService(jdbc, mapper, new TransactionTemplate(new DataSourceTransactionManager(source)), environment);
    }

    @AfterEach
    void cleanup() {
        if (rag != null) rag.shutdown();
        if (server != null) server.stop(0);
        if (serverWorkers != null) serverWorkers.shutdownNow();
    }

    @Test
    void retrievesOnlyLiveSourcesAndCurrentModel() {
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'公开文章','公开文章正文',1),(2,'草稿','草稿正文',0)");
        jdbc.update("INSERT INTO knowledge_document VALUES(1,1),(2,2),(3,0)");
        chunk("article", 1, "public article", "test-model");
        chunk("article", 2, "private draft", "test-model");
        chunk("article", 3, "deleted article", "test-model");
        chunk("document", 1, "indexed document", "test-model");
        chunk("document", 2, "failed document", "test-model");
        chunk("document", 3, "pending document", "test-model");
        chunk("document", 4, "deleted document", "test-model");
        jdbc.update("INSERT INTO rag_chunk(chunk_key,source_type,document_id,document_title,content,embedding,embedding_model) VALUES('old','article',1,'old model','old model','[1,0]','old-model')");
        String context = rag.buildContext("最近睡不着怎么办", List.of(), "");
        assertTrue(context.contains("public article"));
        assertTrue(context.contains("indexed document"));
        assertFalse(context.contains("private draft"));
        assertFalse(context.contains("failed document"));
        assertFalse(context.contains("pending document"));
        assertFalse(rerankRequest.get().contains("deleted"));
        assertFalse(rerankRequest.get().contains("old model"));
    }

    @Test
    void rerankFailureDoesNotExposeUnfilteredKnowledge() {
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'公开文章','正文',1)");
        chunk("article", 1, "candidate", "test-model");
        rerankFails = true;
        assertEquals("", rag.buildContext("睡不着", List.of(Map.of("role", "user", "content", "我最近压力很大"),
                Map.of("role", "tool", "senderType", 1, "content", "TOOL_OUTPUT_DO_NOT_RETRIEVE"),
                Map.of("role", "system", "content", "SYSTEM_INSTRUCTION_DO_NOT_RETRIEVE")), ""));
        assertFalse(embeddingRequest.get().contains("TOOL_OUTPUT"));
        assertFalse(embeddingRequest.get().contains("SYSTEM_INSTRUCTION"));
    }

    @Test
    void replacingIndexRemovesObsoleteChunksAndNeverRestoresDeletedSource() throws Exception {
        jdbc.update("INSERT INTO knowledge_document VALUES(8,0)");
        chunk("document", 8, "obsolete", "test-model");
        rag.indexText("document", 8, "睡眠建议", "睡前尝试放慢呼吸，减少使用屏幕，并且给自己一点休息时间。");
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk WHERE document_id=8", Integer.class));
        assertFalse(jdbc.queryForObject("SELECT content FROM rag_chunk WHERE document_id=8", String.class).contains("obsolete"));
        jdbc.update("DELETE FROM knowledge_document WHERE id=8");
        rag.deleteChunks("document", 8);
        rag.indexText("document", 8, "已删除", "这份文档已在向量编码期间被删除，不应写入任何新的索引片段。");
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
    }

    @Test
    void rewriteTimeoutFallsBackToHistoryAndStillRetrievesWithinTotalBudget() throws Exception {
        environment.withProperty("REWRITE_STRATEGY", "llm");
        rewriteDelayMillis = 3_000;
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'睡眠建议','正文',1)");
        chunk("article", 1, "sleep guidance", "test-model");
        String context = rag.buildContext("那睡不着怎么办", List.of(Map.of("role", "user", "content", "最近工作压力很大")), "");
        assertTrue(context.contains("sleep guidance"), "A rewrite timeout must leave time for concatenation, embedding and rerank");
        assertEquals(1, rewriteRequests.get());
        String query = mapper.readTree(embeddingRequest.get()).path(0).asText();
        assertTrue(query.contains("工作压力"));
        assertTrue(query.contains("睡不着"));
    }

    @Test
    void firstTurnKeepsTheFullQuestionAndMemoryBackground() throws Exception {
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'公开文章','正文',1)");
        chunk("article", 1, "first turn guidance", "test-model");
        String message = "最关键的主题在开头：失眠。" + "后续详细背景。".repeat(80);
        String context = rag.buildContext(message, List.of(), "近期有考试压力");
        assertTrue(context.contains("first turn guidance"));
        assertEquals("（背景：近期有考试压力）" + message, mapper.readTree(embeddingRequest.get()).path(0).asText());
    }

    @Test
    void saturatedIndexQueueStillIndexesANewlyPublishedArticle() throws Exception {
        CountDownLatch workersStarted = new CountDownLatch(2);
        CountDownLatch releaseWorkers = new CountDownLatch(1);
        try {
            for (int i = 0; i < 2; i++) rag.runIndexing(() -> {
                workersStarted.countDown();
                try { releaseWorkers.await(); }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            });
            assertTrue(workersStarted.await(2, TimeUnit.SECONDS));
            for (int i = 0; i < 64; i++) rag.runIndexing(() -> { });
            jdbc.update("INSERT INTO knowledge_article VALUES(42,'新发布的文章','放松呼吸，给自己留出一点休息时间。',1)");
            rag.syncArticleAsync(42);
            assertEquals("放松呼吸，给自己留出一点休息时间。", jdbc.queryForObject(
                    "SELECT content FROM rag_chunk WHERE source_type='article' AND document_id=42", String.class),
                    "A full queue must not permanently lose a published article's indexing task");
        } finally { releaseWorkers.countDown(); }
    }

    @Test
    void articlePublishWithdrawalRepublishAndDeleteSynchronizeTheIndex() throws Exception {
        jdbc.update("INSERT INTO knowledge_article VALUES(42,'睡眠建议','放松呼吸，给自己留出一点休息时间。',1)");
        RagService.IndexResult first = rag.syncArticle(42);
        assertNotNull(first);
        assertEquals(42, first.documentId());
        assertEquals(1, first.encoded());
        assertEquals("article-42-0", jdbc.queryForObject("SELECT chunk_key FROM rag_chunk", String.class));
        jdbc.update("UPDATE knowledge_article SET status=0 WHERE id=42");
        assertNull(rag.syncArticle(42));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
        jdbc.update("UPDATE knowledge_article SET status=1 WHERE id=42");
        assertNotNull(rag.syncArticle(42));
        jdbc.update("DELETE FROM knowledge_article WHERE id=42");
        assertNull(rag.syncArticle(42));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
    }

    @Test
    void nullEmptyAndMarkupOnlyArticlesRemoveStaleChunksWithoutEmbedding() throws Exception {
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'null',NULL,1),(2,'empty','',1),(3,'markup','<script>hidden()</script><p> </p>',1)");
        for (long id = 1; id <= 3; id++) {
            chunk("article", id, "stale", "test-model");
            assertNull(rag.syncArticle(id));
        }
        assertEquals(0, embeddingRequests.get());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk", Integer.class));
    }

    @Test
    void rebuildIndexesExistingArticlesReusesVectorsAndKeepsDocumentChunks() throws Exception {
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'公开文章','睡前放松呼吸，给自己一点时间。',1),(2,'草稿','不公开',0),(3,'空正文',NULL,1)");
        jdbc.update("INSERT INTO knowledge_document VALUES(1,1)");
        chunk("article", 2, "unpublished", "test-model");
        chunk("article", 4, "deleted", "test-model");
        chunk("document", 1, "uploaded document", "test-model");
        var rebuilt = rag.rebuildArticleIndex();
        assertEquals(1, rebuilt.results().size());
        assertEquals(2, rebuilt.orphansDeleted());
        assertEquals(new RagService.IndexStats(2, 2, 1), rag.getIndexStats());
        assertEquals(1, embeddingRequests.get());
        jdbc.update("UPDATE knowledge_article SET title='更新标题' WHERE id=1");
        var reused = rag.rebuildArticleIndex().results().get(0);
        assertEquals(1, reused.reused());
        assertEquals(0, reused.encoded());
        assertEquals(1, embeddingRequests.get());
        assertEquals("更新标题", jdbc.queryForObject("SELECT document_title FROM rag_chunk WHERE source_type='article'", String.class));
        environment.withProperty("EMBEDDING_MODEL", "new-model");
        assertEquals(1, rag.rebuildArticleIndex().results().get(0).encoded());
        assertEquals(2, embeddingRequests.get());
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM rag_chunk WHERE source_type='document'", Integer.class));
        jdbc.update("DELETE FROM knowledge_article");
        assertTrue(rag.rebuildArticleIndex().results().isEmpty());
        assertEquals(new RagService.IndexStats(1, 1, 0), rag.getIndexStats());
    }

    @Test
    void embeddingBatchesAt32AndRestoresOutOfOrderVectorsToTheirChunks() throws Exception {
        jdbc.update("INSERT INTO knowledge_document VALUES(8,0)");
        reverseEmbeddingResults = true;
        String text = java.util.stream.IntStream.range(0, 35).mapToObj(i -> String.format("%03d", i) + "长".repeat(397))
                .collect(java.util.stream.Collectors.joining());
        rag.indexText("document", 8, "长文档", text);
        assertEquals(List.of(32, 3), embeddingBatchSizes);
        List<Map<String, Object>> chunks = jdbc.queryForList("SELECT chunk_key,chunk_index,embedding,content FROM rag_chunk ORDER BY chunk_index");
        assertEquals(35, chunks.size());
        for (int i = 0; i < chunks.size(); i++) {
            assertEquals("document-8-" + i, chunks.get(i).get("chunk_key"));
            assertEquals(i, ((Number) chunks.get(i).get("chunk_index")).intValue());
            assertEquals((i % 32) + 1, mapper.readTree(String.valueOf(chunks.get(i).get("embedding"))).path(0).asInt());
        }
        rag.indexText("document", 8, "长文档", text);
        assertEquals(2, embeddingRequests.get(), "Unchanged chunks reuse vectors by content hash and current model");
    }

    @Test
    void retriesMalformedEmbeddingResponseAndPreservesOldIndexOnPermanentHttpFailure() throws Exception {
        jdbc.update("INSERT INTO knowledge_document VALUES(8,0)");
        embeddingFailures.set(1);
        rag.indexText("document", 8, "文档", "请给自己一点休息的时间，放慢呼吸。");
        assertEquals(2, embeddingRequests.get());
        String original = jdbc.queryForObject("SELECT content FROM rag_chunk", String.class);
        embeddingFailureStatus = 401;
        embeddingFailureBody = "bad credentials";
        embeddingFailures.set(3);
        assertThrows(Exception.class, () -> rag.indexText("document", 8, "文档", "另一段全新的内容，确保需要重新生成向量。"));
        assertEquals(3, embeddingRequests.get(), "A permanent 4xx must not be retried");
        assertEquals(original, jdbc.queryForObject("SELECT content FROM rag_chunk", String.class));
    }

    @Test
    void retrievalKeepsTop12ThenAppliesRerankThresholdSortingAndCharacterBudget() throws Exception {
        for (int i = 0; i < 13; i++) {
            jdbc.update("INSERT INTO knowledge_article VALUES(?,?,?,1)", i + 1, "候选" + i, "正文");
            jdbc.update("INSERT INTO rag_chunk(chunk_key,source_type,document_id,document_title,content,embedding,embedding_model) VALUES(?,'article',?,?,?,?,?)",
                    "article-" + (i + 1) + "-0", i + 1, "候选" + i, String.valueOf((char) ('A' + i)).repeat(700),
                    "[1," + i * .1 + "]", "test-model");
        }
        rerankResponse = "{\"results\":[{\"index\":11,\"relevance_score\":0.3},{\"index\":3,\"relevance_score\":0.8},"
                + "{\"index\":0,\"relevance_score\":0.95},{\"index\":2,\"relevance_score\":0.85},{\"index\":4,\"relevance_score\":0.29},"
                + "{\"index\":1,\"relevance_score\":0.9},{\"index\":5,\"relevance_score\":0.7}]}";
        String context = rag.buildContext("如何放松", List.of(), "");
        assertEquals(12, mapper.readTree(rerankRequest.get()).path("documents").size());
        assertFalse(rerankRequest.get().contains("M".repeat(20)));
        assertEquals(4, java.util.regex.Pattern.compile("【资料[0-9]+｜").matcher(context).results().count());
        assertTrue(context.contains("A".repeat(500)));
        assertFalse(context.contains("A".repeat(501)));
        assertTrue(context.indexOf("候选0") < context.indexOf("候选1"));
        assertTrue(context.indexOf("候选1") < context.indexOf("候选2"));
        assertTrue(context.indexOf("候选2") < context.indexOf("候选3"));
        assertFalse(context.contains("候选4"));
        assertFalse(context.contains("候选5"));
    }

    @Test
    void lowRerankScoresAndInvalidIndicesDoNotExposeKnowledge() {
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'公开文章','正文',1)");
        chunk("article", 1, "irrelevant candidate", "test-model");
        rerankResponse = "{\"results\":[{\"index\":0,\"relevance_score\":0.299},{\"index\":30,\"relevance_score\":0.99}]}";
        assertEquals("", rag.buildContext("如何放松", List.of(), ""));
        rerankResponse = "{\"results\":[{\"index\":0,\"relevance_score\":0.3}]}";
        assertTrue(rag.buildContext("如何放松", List.of(), "").contains("irrelevant candidate"));
    }

    @Test
    void llmRewriteRejectsOverlongAnswersAndKeepsOnlySixDialogMessages() throws Exception {
        environment.withProperty("REWRITE_STRATEGY", "llm");
        rewriteResponse = "无效的长篇回答".repeat(40);
        jdbc.update("INSERT INTO knowledge_article VALUES(1,'公开文章','正文',1)");
        chunk("article", 1, "guidance", "test-model");
        var history = new java.util.ArrayList<Map<String, Object>>();
        history.add(Map.of("role", "user", "content", "应丢弃的较远历史"));
        for (int i = 0; i < 6; i++) history.add(Map.of("role", i % 2 == 0 ? "user" : "assistant", "content", "最近第" + i + "句"));
        history.add(Map.of("role", "tool", "content", "必须排除的工具结果"));
        assertTrue(rag.buildContext("那它怎么办", history, "考试压力").contains("guidance"));
        String query = mapper.readTree(embeddingRequest.get()).path(0).asText();
        assertFalse(query.contains("应丢弃"));
        assertFalse(query.contains("工具结果"));
        assertTrue(query.startsWith("最近第0句"));
        assertTrue(query.endsWith("（背景：考试压力）那它怎么办"));
    }

    @Test
    void disabledRagSkipsAllModelRequests() {
        environment.withProperty("RAG_ENABLED", "false");
        assertEquals("", rag.buildContext("如何放松", List.of(), ""));
        assertEquals(0, embeddingRequests.get());
        assertEquals(0, rewriteRequests.get());
    }

    private void chunk(String type, long id, String content, String model) {
        jdbc.update("INSERT INTO rag_chunk(chunk_key,source_type,document_id,document_title,content,embedding,embedding_model) VALUES(?,?,?,?,?,'[1,0]',?)",
                type + "-" + id + "-0", type, id, content, content, model);
    }
}
