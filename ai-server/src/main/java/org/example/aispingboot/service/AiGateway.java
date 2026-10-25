package org.example.aispingboot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** OpenAI compatible transport shared by chat, memory extraction and emotion analysis. */
@Service
public class AiGateway {
    private final Environment environment;
    private final ObjectMapper mapper;
    private final WebClient webClient;
    private final Duration connectTimeout;
    private final Duration idleTimeout;

    @Autowired
    public AiGateway(Environment environment, ObjectMapper mapper) {
        this(environment, mapper, WebClient.builder().codecs(codecs -> codecs.defaultCodecs().maxInMemorySize(1024 * 1024)).build());
    }

    AiGateway(Environment environment, ObjectMapper mapper, WebClient webClient) {
        this(environment,mapper,webClient,Duration.ofSeconds(60),Duration.ofSeconds(30));
    }

    AiGateway(Environment environment,ObjectMapper mapper,WebClient webClient,Duration connectTimeout,Duration idleTimeout) {
        this.environment = environment;
        this.mapper = mapper;
        this.webClient = webClient;
        this.connectTimeout=connectTimeout;
        this.idleTimeout=idleTimeout;
    }

    public boolean enabled() {
        return environment.getProperty("app.ai-enabled", Boolean.class, false) && usableKey(apiKey());
    }

    public String model() {
        return property("AI_MODEL", "spring.ai.openai.chat.options.model", "deepseek-flash");
    }

    public String apiKey() {
        String key = firstNonBlank("AI_API_KEY", "DEEPSEEK_API_KEY", "SILICONFLOW_API_KEY");
        return key.isBlank() ? environment.getProperty("spring.ai.openai.api-key", "") : key;
    }

    public String baseUrl() {
        return property("AI_BASE_URL", "spring.ai.openai.base-url", "https://api.deepseek.com");
    }

    public boolean memoryEnabled() {
        return environment.getProperty("MEMORY_ENABLED", Boolean.class, true);
    }

    public String memoryKey() {
        return firstNonBlank("MEMORY_API_KEY", "REWRITE_API_KEY", "EMBEDDING_API_KEY");
    }

    public String memoryBaseUrl() {
        String value = firstNonBlank("MEMORY_BASE_URL", "REWRITE_BASE_URL", "EMBEDDING_BASE_URL");
        return value.isBlank() ? "https://api.siliconflow.cn/v1" : value;
    }

    public String memoryModel() {
        String value = firstNonBlank("MEMORY_MODEL", "REWRITE_MODEL");
        return value.isBlank() ? "inclusionAI/Ling-mini-2.0" : value;
    }

    public Flux<JsonNode> stream(List<Map<String, Object>> messages, List<Map<String, Object>> tools) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model());
        body.put("messages", messages);
        body.put("stream", true);
        if (tools != null && !tools.isEmpty()) {
            body.put("tools", tools);
            body.put("tool_choice", "auto");
        }
        // Own response cancellation so an idle failure never waits for the stalled body to drain.
        Flux<DataBuffer> wire=webClient.post().uri(endpoint(baseUrl()))
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey())
                .contentType(MediaType.APPLICATION_JSON).accept(MediaType.TEXT_EVENT_STREAM)
                .bodyValue(body).exchange()
                .timeout(connectTimeout,Mono.error(new IllegalStateException("AI 服务连接超时")))
                .flatMapMany(response -> {
                    if(!response.statusCode().is2xxSuccessful()){
                        response.releaseBody().timeout(idleTimeout).onErrorComplete().subscribe();
                        return Flux.error(new IllegalStateException("AI 服务请求失败: HTTP "+response.statusCode().value()));
                    }
                    return response.bodyToFlux(DataBuffer.class).timeout(idleTimeout,Flux.error(new IllegalStateException("AI 服务响应中断，请重试")));
                }).doOnDiscard(DataBuffer.class,DataBufferUtils::release);
        Flux<String> lines=Flux.defer(()->{
            java.io.ByteArrayOutputStream pending=new java.io.ByteArrayOutputStream();
            return wire.concatMap(buffer->{
                List<String> complete=new java.util.ArrayList<>();
                try{while(buffer.readableByteCount()>0){byte value=buffer.read();if(value=='\n'){complete.add(pending.toString(java.nio.charset.StandardCharsets.UTF_8));pending.reset();}else pending.write(value);}}
                finally{DataBufferUtils.release(buffer);}
                return Flux.fromIterable(complete);
            });
        });
        return lines.map(String::trim).filter(line -> line.startsWith("data:"))
                .map(line -> line.substring(5).trim())
                .filter(data -> !data.isBlank() && !"[DONE]".equals(data))
                .mapNotNull(data -> {
                    try {
                        JsonNode json = mapper.readTree(data);
                        JsonNode delta=json.path("choices").path(0).path("delta");
                        return delta.isObject()?delta:null;
                    } catch (java.io.IOException exception) {
                        return null;
                    }
                });
    }

    public String complete(String baseUrl, String key, String model, List<Map<String, Object>> messages, Duration timeout) {
        return complete(baseUrl,key,model,messages,timeout,Map.of("temperature",0,"max_tokens",1200));
    }

    public String complete(String baseUrl,String key,String model,List<Map<String,Object>> messages,Duration timeout,Map<String,Object> options) {
        Map<String,Object> body=new LinkedHashMap<>();
        body.put("model",model);body.put("messages",messages);body.putAll(options);
        JsonNode json = webClient.post().uri(endpoint(baseUrl))
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key).contentType(MediaType.APPLICATION_JSON)
                .bodyValue(body).retrieve().bodyToMono(JsonNode.class).timeout(timeout).block(timeout.plusSeconds(1));
        if (json == null || json.has("error")) throw new IllegalStateException("AI 服务返回错误");
        String content = json.path("choices").path(0).path("message").path("content").asText("");
        if (content.isBlank()) throw new IllegalStateException("AI 服务返回空内容");
        return content;
    }

    public static String endpoint(String baseUrl) {
        String clean = baseUrl.replaceAll("/+$", "");
        return clean.endsWith("/chat/completions") ? clean : clean + "/chat/completions";
    }

    private boolean usableKey(String key) {
        return !key.isBlank() && !"disabled".equalsIgnoreCase(key);
    }

    private String firstNonBlank(String... keys) {
        for (String key : keys) {
            String value = environment.getProperty(key, "").trim();
            if (!value.isBlank()) return value;
        }
        return "";
    }

    private String property(String primary, String secondary, String fallback) {
        String value = environment.getProperty(primary, "").trim();
        return value.isBlank() ? environment.getProperty(secondary, fallback) : value;
    }
}
