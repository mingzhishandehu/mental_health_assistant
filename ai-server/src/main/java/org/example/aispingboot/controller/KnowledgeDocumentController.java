package org.example.aispingboot.controller;

import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.KnowledgeDocumentService;
import org.example.aispingboot.util.AuthContext;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/knowledge-document")
public class KnowledgeDocumentController {
    private final KnowledgeDocumentService documents;

    public KnowledgeDocumentController(KnowledgeDocumentService documents) { this.documents = documents; }

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<Map<String, Object>> upload(@RequestParam(value = "file", required = false) MultipartFile file) throws IOException {
        AuthContext.requireAdmin();
        return Result.ok(documents.upload(file));
    }

    @GetMapping("/list")
    public Result<List<Map<String, Object>>> list() { return Result.ok(documents.list()); }

    @PostMapping("/{id}/reindex")
    public Result<Void> reindex(@PathVariable long id) { documents.reindex(id); return Result.ok(); }

    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable long id) { documents.delete(id); return Result.ok(); }
}
