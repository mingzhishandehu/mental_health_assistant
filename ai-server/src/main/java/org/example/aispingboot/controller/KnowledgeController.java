package org.example.aispingboot.controller;

import jakarta.validation.constraints.NotNull;
import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.AppDataService;
import org.example.aispingboot.service.RagService;
import org.example.aispingboot.util.AuthContext;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/knowledge")
public class KnowledgeController {
    private final AppDataService dataService;
    private final RagService rag;

    public KnowledgeController(AppDataService dataService, RagService rag) {
        this.dataService = dataService;
        this.rag = rag;
    }

    @GetMapping("/category/tree")
    public Result<List<Map<String, Object>>> categoryTree() {
        return Result.ok(dataService.categoryTree());
    }

    @GetMapping("/index/stats")
    public Result<RagService.IndexStats> indexStats() {
        AuthContext.requireAdmin();
        return Result.ok(rag.getIndexStats());
    }

    @PostMapping("/index/rebuild")
    public Result<RagService.RebuildResult> rebuildIndex() throws Exception {
        AuthContext.requireAdmin();
        return Result.ok(rag.rebuildArticleIndex());
    }

    @GetMapping("/article/page")
    public Result<Map<String, Object>> page(@RequestParam Map<String, String> params) {
        return Result.ok(dataService.articlePage(params, !AuthContext.isAdmin()));
    }

    @GetMapping("/article/{id}")
    public Result<Map<String, Object>> detail(@PathVariable long id, @RequestParam(defaultValue = "0") String preview) {
        return Result.ok(dataService.articleDetail(id, !"1".equals(preview), !AuthContext.isAdmin()));
    }

    @PostMapping("/article")
    public Result<Map<String, Object>> create(@RequestBody Map<String, Object> data) {
        Map<String, Object> article = dataService.saveArticle(data, null);
        rag.syncArticleAsync(((Number) article.get("id")).longValue());
        return Result.ok(article);
    }

    @PutMapping("/article/{id}")
    public Result<Map<String, Object>> update(@PathVariable long id, @RequestBody Map<String, Object> data) {
        Map<String, Object> article = dataService.saveArticle(data, id);
        rag.syncArticleAsync(id);
        return Result.ok(article);
    }

    @PutMapping("/article/{id}/status")
    public Result<Void> status(@PathVariable long id, @RequestBody Map<String, Object> data) {
        Object value = data.get("status");
        dataService.changeArticleStatus(id, value instanceof Number ? ((Number) value).intValue() : Integer.parseInt(String.valueOf(value)));
        rag.syncArticleAsync(id);
        return Result.ok();
    }

    @DeleteMapping("/article/{id}")
    public Result<Void> delete(@PathVariable long id) {
        dataService.deleteArticle(id);
        rag.syncArticleAsync(id);
        return Result.ok();
    }
}
