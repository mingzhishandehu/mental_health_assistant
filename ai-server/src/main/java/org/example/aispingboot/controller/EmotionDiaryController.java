package org.example.aispingboot.controller;

import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.AppDataService;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/emotion-diary")
public class EmotionDiaryController {
    private final AppDataService dataService;

    public EmotionDiaryController(AppDataService dataService) {
        this.dataService = dataService;
    }

    @PostMapping
    public Result<Map<String, Object>> create(@RequestBody Map<String, Object> data) {
        return Result.ok(dataService.addDiary(data));
    }

    @GetMapping("/my/page")
    public Result<Map<String, Object>> myPage(@RequestParam Map<String, String> params) {
        return Result.ok(dataService.myDiaryPage(params));
    }

    @GetMapping("/admin/page")
    public Result<Map<String, Object>> page(@RequestParam Map<String, String> params) {
        return Result.ok(dataService.diaryPage(params));
    }

    /** 资源式兼容路径：普通用户只能删除自己的日记。 */
    @DeleteMapping({"/my/{id}", "/{id}"})
    public Result<Void> deleteOwn(@PathVariable long id) {
        dataService.deleteOwnDiary(id);
        return Result.ok();
    }

    @DeleteMapping("/admin/{id}")
    public Result<Void> delete(@PathVariable long id) {
        dataService.deleteDiary(id);
        return Result.ok();
    }
}
