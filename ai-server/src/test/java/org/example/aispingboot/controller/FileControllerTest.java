package org.example.aispingboot.controller;

import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.service.AppDataService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class FileControllerTest {
    @TempDir Path directory;
    JdbcTemplate jdbc;
    FileController controller;
    final byte[] png = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==");

    @BeforeEach
    void setup() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", ""));
        jdbc.execute("CREATE TABLE uploaded_file(business_type VARCHAR(50),business_id VARCHAR(100),business_field VARCHAR(100),original_name VARCHAR(255),stored_name VARCHAR(255),file_path VARCHAR(500),content_type VARCHAR(100),file_size BIGINT)");
        controller = new FileController(new AppDataService(jdbc), directory.toString());
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(7L, null, List.of(new SimpleGrantedAuthority("ROLE_2"))));
    }

    @AfterEach
    void cleanup() { SecurityContextHolder.clearContext(); }

    @Test
    void usesDetectedRasterExtensionEvenIfOriginalNameIsHtml() throws Exception {
        controller.upload(new MockMultipartFile("file", "cover.html", "image/png", png), "article", "1", "cover");
        String storedName = jdbc.queryForObject("SELECT stored_name FROM uploaded_file", String.class);
        assertTrue(storedName.endsWith(".png"));
        assertArrayEquals(png, Files.readAllBytes(directory.resolve(storedName)));
    }

    @Test
    void rejectsSvgSpoofedImagesAndNonAdmins() {
        assertThrows(BusinessException.class, () -> controller.upload(new MockMultipartFile("file", "image.svg", "image/svg+xml", "<svg onload='alert(1)'/>".getBytes(StandardCharsets.UTF_8)), null, null, null));
        assertThrows(BusinessException.class, () -> controller.upload(new MockMultipartFile("file", "image.png", "image/png", "<html>hello</html>".getBytes(StandardCharsets.UTF_8)), null, null, null));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(7L, null, List.of(new SimpleGrantedAuthority("ROLE_1"))));
        assertThrows(BusinessException.class, () -> controller.upload(new MockMultipartFile("file", "image.png", "image/png", png), null, null, null));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM uploaded_file", Integer.class));
    }

    @Test
    void cleansUpFileWhenMetadataInsertFails() throws Exception {
        jdbc.execute("DROP TABLE uploaded_file");
        assertThrows(RuntimeException.class, () -> controller.upload(new MockMultipartFile("file", "image.png", "image/png", png), null, null, null));
        try (var files = Files.list(directory)) { assertEquals(0, files.count()); }
    }

    @Test
    void acceptsAllOriginalRasterFormatsAndPersistsBusinessMetadata() throws Exception {
        byte[][] images = {png, new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, 1},
                "GIF89a".getBytes(StandardCharsets.US_ASCII), "RIFF1234WEBP".getBytes(StandardCharsets.US_ASCII)};
        String[] types = {"image/png", "image/jpeg", "image/gif", "image/webp"};
        String[] extensions = {".png", ".jpg", ".gif", ".webp"};
        for (int i = 0; i < images.length; i++) {
            controller.upload(new MockMultipartFile("file", "中文封面" + i, types[i], images[i]), "knowledge_article", "42", "cover");
            String stored = jdbc.queryForObject("SELECT stored_name FROM uploaded_file WHERE content_type=?", String.class, types[i]);
            assertTrue(stored.endsWith(extensions[i]));
            assertEquals("knowledge_article", jdbc.queryForObject("SELECT business_type FROM uploaded_file WHERE stored_name=?", String.class, stored));
            assertEquals("42", jdbc.queryForObject("SELECT business_id FROM uploaded_file WHERE stored_name=?", String.class, stored));
            assertEquals("cover", jdbc.queryForObject("SELECT business_field FROM uploaded_file WHERE stored_name=?", String.class, stored));
            assertArrayEquals(images[i], Files.readAllBytes(directory.resolve(stored)));
        }
        assertEquals(4, jdbc.queryForObject("SELECT COUNT(*) FROM uploaded_file", Integer.class));
    }

    @Test
    void rejectsMissingEmptyOversizedAndMismatchedMimeBeforeWriting() throws Exception {
        assertThrows(BusinessException.class, () -> controller.upload(null, null, null, null));
        assertThrows(BusinessException.class, () -> controller.upload(new MockMultipartFile("file", "empty.png", "image/png", new byte[0]), null, null, null));
        var oversized = new MockMultipartFile("file", "big.png", "image/png", png) {
            @Override public long getSize() { return 5L * 1024 * 1024 + 1; }
        };
        assertThrows(BusinessException.class, () -> controller.upload(oversized, null, null, null));
        assertThrows(BusinessException.class, () -> controller.upload(new MockMultipartFile("file", "wrong.jpg", "image/jpeg", png), null, null, null));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM uploaded_file", Integer.class));
        try (var files = Files.list(directory)) { assertEquals(0, files.count()); }
    }
}
