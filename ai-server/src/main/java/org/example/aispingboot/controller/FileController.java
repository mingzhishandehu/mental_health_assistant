package org.example.aispingboot.controller;

import org.example.aispingboot.common.Result;
import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.service.AppDataService;
import org.example.aispingboot.util.AuthContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/file")
public class FileController {
    private final AppDataService dataService;
    private final Path uploadDir;

    public FileController(AppDataService dataService, @Value("${app.upload-dir:${user.dir}/uploads}") String uploadDir) {
        this.dataService = dataService;
        this.uploadDir = Paths.get(uploadDir).toAbsolutePath().normalize();
    }

    @PostMapping("/upload")
    public Result<Map<String, Object>> upload(@RequestParam(value = "file", required = false) MultipartFile file,
                                               @RequestParam(required = false) String businessType,
                                               @RequestParam(required = false) String businessId,
                                               @RequestParam(required = false) String businessField) throws IOException {
        AuthContext.requireAdmin();
        if (file == null || file.isEmpty() || file.getSize() > 5 * 1024 * 1024) throw new BusinessException("400", "文件为空或超过5MB限制");
        byte[] bytes = file.getBytes();
        if (bytes.length > 5 * 1024 * 1024) throw new BusinessException("400", "文件超过5MB限制");
        String contentType = file.getContentType();
        String actualType = detectImage(bytes);
        if (actualType == null || contentType == null || !actualType.equals(contentType.toLowerCase(Locale.ROOT))) {
            throw new BusinessException("400", "只允许上传 PNG、JPEG、GIF 或 WebP 图片文件");
        }
        String extension = switch (actualType) {
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/gif" -> ".gif";
            default -> ".webp";
        };
        String storedName = UUID.randomUUID() + extension;
        Files.createDirectories(uploadDir);
        Path target = uploadDir.resolve(storedName);
        Files.write(target, bytes, StandardOpenOption.CREATE_NEW);
        String relativePath = "/uploads/" + storedName;
        try {
            return Result.ok(dataService.saveFile(businessType, businessId, businessField, file.getOriginalFilename(), storedName, relativePath, actualType, bytes.length));
        } catch (RuntimeException error) {
            try { Files.deleteIfExists(target); } catch (IOException cleanup) { error.addSuppressed(cleanup); }
            throw error;
        }
    }

    private static String detectImage(byte[] bytes) {
        if (bytes.length >= 8 && bytes[0] == (byte) 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G'
                && bytes[4] == 13 && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10) return "image/png";
        if (bytes.length >= 3 && bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff) return "image/jpeg";
        if (bytes.length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8'
                && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') return "image/gif";
        if (bytes.length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') return "image/webp";
        return null;
    }
}
