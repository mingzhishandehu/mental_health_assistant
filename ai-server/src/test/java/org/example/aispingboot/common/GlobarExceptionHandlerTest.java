package org.example.aispingboot.common;

import com.auth0.jwt.exceptions.JWTVerificationException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.example.aispingboot.exception.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

import java.sql.SQLException;
import java.util.Map;

import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class GlobarExceptionHandlerTest {
    private MockMvc http;

    @BeforeEach void setUp() {
        http = MockMvcBuilders.standaloneSetup(new Endpoints()).setControllerAdvice(new GlobarExceptionHandler()).build();
    }

    @Test void databaseFailuresUseTheEnvelopeWithoutExposingSqlOrInternalDetails() throws Exception {
        http.perform(get("/failures/system"))
                .andExpect(status().isInternalServerError()).andExpect(jsonPath("code").value("500"))
                .andExpect(jsonPath("msg").value("系统错误"))
                .andExpect(content().string(not(containsString("SELECT"))))
                .andExpect(content().string(not(containsString("private-value"))))
                .andExpect(content().string(not(containsString("stackTrace"))));
    }

    @Test void businessFailuresKeepHttp200AndTheirExistingData() throws Exception {
        http.perform(get("/failures/business")).andExpect(status().isOk())
                .andExpect(jsonPath("code").value("409")).andExpect(jsonPath("data.retry").value(true));
    }

    @Test void malformedJsonAndInvalidBindingUseUnifiedParameterErrors() throws Exception {
        http.perform(post("/failures/payload").contentType(MediaType.APPLICATION_JSON).content("{\"username\": \"private-value\""))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("400"))
                .andExpect(content().string(not(containsString("private-value"))));
        http.perform(get("/failures/number/not-a-number")).andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("400"));
        http.perform(get("/failures/query")).andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("400"));
    }

    @Test void beanValidationProvidesTheConfiguredMessage() throws Exception {
        http.perform(post("/failures/payload").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("400"))
                .andExpect(jsonPath("msg").value("姓名不能为空"));
    }

    @Test void oversizedUploadsReturn413() throws Exception {
        http.perform(get("/failures/upload")).andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("code").value("413")).andExpect(jsonPath("msg").value("上传文件超过大小限制"));
    }

    @Test void authenticationAndAuthorizationUseTheirHttpStatus() throws Exception {
        http.perform(get("/failures/jwt")).andExpect(status().isUnauthorized()).andExpect(jsonPath("code").value("A0230"));
        http.perform(get("/failures/authentication")).andExpect(status().isUnauthorized()).andExpect(jsonPath("code").value("A0301"));
        http.perform(get("/failures/forbidden")).andExpect(status().isForbidden()).andExpect(jsonPath("code").value("A0231"));
    }

    @Test void unsupportedMethodsAndMediaTypesKeepTheEnvelope() throws Exception {
        http.perform(put("/failures/payload")).andExpect(status().isMethodNotAllowed()).andExpect(jsonPath("code").value("405"));
        http.perform(post("/failures/payload").contentType(MediaType.TEXT_PLAIN).content("hello"))
                .andExpect(status().isUnsupportedMediaType()).andExpect(jsonPath("code").value("415"));
    }

    @RestController
    static class Endpoints {
        @GetMapping("/failures/system") void system() { throw new BadSqlGrammarException("task", "SELECT password FROM private_table", new SQLException("private-value")); }
        @GetMapping("/failures/business") void business() { throw new BusinessException("409", "正在处理中", Map.of("retry", true)); }
        @GetMapping("/failures/jwt") void jwt() { throw new JWTVerificationException("private-value"); }
        @GetMapping("/failures/authentication") void authentication() { throw new AuthenticationCredentialsNotFoundException("private-value"); }
        @GetMapping("/failures/forbidden") void forbidden() { throw new AccessDeniedException("private-value"); }
        @GetMapping("/failures/upload") void upload() { throw new MaxUploadSizeExceededException(20); }
        @GetMapping("/failures/number/{id}") void number(@PathVariable long id) { }
        @GetMapping("/failures/query") void query(@RequestParam int value) { }
        @PostMapping("/failures/payload") void payload(@Valid @RequestBody Payload payload) { }
    }

    record Payload(@NotBlank(message = "姓名不能为空") String username) { }
}
