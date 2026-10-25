package org.example.aispingboot.service;

import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.util.AuthContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class KnowledgeDocumentService {
    private static final Logger log = LoggerFactory.getLogger(KnowledgeDocumentService.class);
    private static final long MAX_FILE_SIZE = 20L * 1024 * 1024;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final RagService rag;
    private final KnowledgeFileParser parser;
    private final Path uploadRoot;
    private final Object[] locks = new Object[64];

    public KnowledgeDocumentService(JdbcTemplate jdbc, TransactionTemplate transaction, RagService rag,
                                    KnowledgeFileParser parser, @Value("${app.upload-dir:${user.dir}/uploads}") String uploadDir) {
        this.jdbc = jdbc;
        this.transaction = transaction;
        this.rag = rag;
        this.parser = parser;
        this.uploadRoot = Path.of(uploadDir).toAbsolutePath().normalize();
        for (int i = 0; i < locks.length; i++) locks[i] = new Object();
    }

    public Map<String, Object> upload(MultipartFile file) throws IOException {
        AuthContext.requireAdmin();
        long userId = AuthContext.currentUserId();
        if (file == null || file.isEmpty() || file.getSize() > MAX_FILE_SIZE) throw new BusinessException("400", "文件为空或超过 20MB 限制");
        String name = file.getOriginalFilename() == null ? "" : file.getOriginalFilename().replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1);
        if (!KnowledgeFileParser.supported(name)) throw new BusinessException("400", "只支持 .pdf / .docx / .txt 文件");
        byte[] bytes = file.getBytes();
        if (bytes.length > MAX_FILE_SIZE) throw new BusinessException("400", "文件超过 20MB 限制");
        String hash = RagService.hash(bytes);
        List<Map<String, Object>> existing = jdbc.queryForList("SELECT id,title,status FROM knowledge_document WHERE file_hash=?", hash);
        if (!existing.isEmpty()) return response(existing.get(0), true);
        String extension = KnowledgeFileParser.extension(name);
        String title = name.substring(0, name.length() - extension.length());
        if (title.isBlank()) title = "未命名文档";
        title = title.substring(0, Math.min(200, title.length()));
        Files.createDirectories(uploadRoot);
        Files.createDirectories(uploadRoot.resolve("knowledge"));
        String storedPath = "knowledge/" + UUID.randomUUID() + extension;
        Path target = safePath(storedPath);
        Files.write(target, bytes, StandardOpenOption.CREATE_NEW);
        String inferredMimeType = switch (extension) {
            case ".pdf" -> "application/pdf";
            case ".docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            default -> "text/plain";
        };
        String mimeType = file.getContentType() == null ? inferredMimeType : file.getContentType();
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        String finalTitle = title;
        // Preserve the extension even when a long original name needs to fit the metadata column.
        String originalName = name.length() <= 255 ? name : name.substring(0, 255 - extension.length()) + extension;
        try {
            jdbc.update(connection -> {
                var statement = connection.prepareStatement("INSERT INTO knowledge_document(title,original_name,stored_path,mime_type,file_size,file_hash,status,uploaded_by) VALUES(?,?,?,?,?,?,0,?)", new String[]{"id"});
                statement.setString(1, finalTitle);
                statement.setString(2, originalName);
                statement.setString(3, storedPath);
                statement.setString(4, mimeType);
                statement.setLong(5, bytes.length);
                statement.setString(6, hash);
                statement.setLong(7, userId);
                return statement;
            }, keys);
        } catch (DuplicateKeyException duplicate) {
            try { Files.deleteIfExists(target); } catch (IOException cleanup) { log.warn("Could not clean up duplicate knowledge upload"); }
            List<Map<String, Object>> rows = jdbc.queryForList("SELECT id,title,status FROM knowledge_document WHERE file_hash=?", hash);
            if (rows.isEmpty()) throw duplicate;
            return response(rows.get(0), true);
        } catch (RuntimeException error) {
            try { Files.deleteIfExists(target); } catch (IOException cleanup) { log.warn("Could not clean up rejected knowledge upload"); }
            throw error;
        }
        Number id = keys.getKey();
        if (id == null) throw new IllegalStateException("文档记录写入失败");
        indexAsync(id.longValue());
        return Map.of("id", id.longValue(), "title", finalTitle, "status", 0, "duplicated", false);
    }

    public List<Map<String, Object>> list() {
        AuthContext.requireAdmin();
        return jdbc.queryForList("SELECT d.id,d.title,d.original_name AS originalName,d.mime_type AS mimeType,d.file_size AS fileSize,"
                + "d.text_length AS textLength,d.status,d.error_message AS errorMessage,d.uploaded_by AS uploadedBy,"
                + "u.nickname AS uploadedByName,d.created_at AS createdAt,"
                + "(SELECT COUNT(*) FROM rag_chunk c WHERE c.source_type='document' AND c.document_id=d.id) AS chunkCount "
                + "FROM knowledge_document d LEFT JOIN `user` u ON u.id=d.uploaded_by ORDER BY d.id DESC");
    }

    public void reindex(long id) {
        AuthContext.requireAdmin();
        validateId(id);
        if (getDocument(id).isEmpty()) throw new BusinessException("404", "文档不存在");
        indexAsync(id);
    }

    private void indexAsync(long id) {
        jdbc.update("UPDATE knowledge_document SET status=0,error_message=NULL WHERE id=?", id);
        try {
            rag.runIndexing(() -> {
                synchronized (locks[(int) (id % locks.length)]) { index(id); }
            });
        } catch (RuntimeException busy) {
            fail(id, "索引队列繁忙，请稍后重新索引");
        }
    }

    private void index(long id) {
        List<Map<String, Object>> rows = getDocument(id);
        if (rows.isEmpty()) return;
        Map<String, Object> row = rows.get(0);
        try {
            jdbc.update("UPDATE knowledge_document SET status=0,error_message=NULL WHERE id=?", id);
            String text = parser.parse(safePath(String.valueOf(row.get("stored_path"))), String.valueOf(row.get("original_name")));
            rag.indexText("document", id, String.valueOf(row.get("title")), text);
            jdbc.update("UPDATE knowledge_document SET status=1,text_length=?,error_message=NULL WHERE id=?", text.length(), id);
        } catch (Exception error) {
            fail(id, error.getMessage() == null ? "文档解析或索引失败" : error.getMessage());
            log.warn("Knowledge document {} indexing failed: {}", id, error.getMessage());
            if (error instanceof InterruptedException) Thread.currentThread().interrupt();
        } finally {
            // A delete may complete while parsing/encoding is in flight. Retry disk cleanup after readers close.
            if (getDocument(id).isEmpty()) {
                try { Files.deleteIfExists(safePath(String.valueOf(row.get("stored_path")))); }
                catch (IOException cleanup) { log.warn("Knowledge document {} file cleanup failed", id); }
            }
        }
    }

    private void fail(long id, String message) {
        transaction.executeWithoutResult(status -> {
            jdbc.queryForList("SELECT id FROM knowledge_document WHERE id=? FOR UPDATE", id);
            rag.deleteChunks("document", id);
            jdbc.update("UPDATE knowledge_document SET status=2,error_message=? WHERE id=?", message.substring(0, Math.min(500, message.length())), id);
        });
    }

    public void delete(long id) {
        AuthContext.requireAdmin();
        validateId(id);
        List<Map<String, Object>> rows = getDocument(id);
        if (rows.isEmpty()) return;
        transaction.executeWithoutResult(status -> {
            jdbc.queryForList("SELECT id FROM knowledge_document WHERE id=? FOR UPDATE", id);
            rag.deleteChunks("document", id);
            jdbc.update("DELETE FROM knowledge_document WHERE id=?", id);
        });
        try { Files.deleteIfExists(safePath(String.valueOf(rows.get(0).get("stored_path")))); }
        catch (IOException error) { log.warn("Knowledge document {} file cleanup failed", id); }
    }

    private List<Map<String, Object>> getDocument(long id) {
        return jdbc.queryForList("SELECT * FROM knowledge_document WHERE id=?", id);
    }

    private Path safePath(String storedPath) throws IOException {
        Path base = uploadRoot.toRealPath();
        Path knowledge = base.resolve("knowledge").normalize();
        Path candidate = base.resolve(storedPath.replace('\\', '/')).normalize();
        if (!candidate.startsWith(knowledge) || candidate.equals(knowledge)) throw new IOException("文档路径无效");
        if (Files.exists(candidate, LinkOption.NOFOLLOW_LINKS)) {
            if (!candidate.toRealPath().startsWith(knowledge) || !Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) throw new IOException("文档路径无效");
        } else if (!candidate.getParent().toRealPath().equals(knowledge)) throw new IOException("文档路径无效");
        if (!knowledge.toRealPath().equals(knowledge)) throw new IOException("知识目录不能使用符号链接");
        return candidate;
    }

    private static Map<String, Object> response(Map<String, Object> row, boolean duplicated) {
        return Map.of("id", row.get("id"), "title", row.get("title"), "status", row.get("status"),
                "duplicated", duplicated, "message", "这份文件已经在知识库里了");
    }

    private static void validateId(long id) {
        if (id <= 0) throw new BusinessException("400", "文档ID格式错误");
    }
}
