package org.example.aispingboot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.http.HttpStatus;
import org.springframework.core.io.buffer.DefaultDataBufferFactory;
import org.springframework.web.reactive.function.client.ClientRequest;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class AiGatewayTest {
    private static ClientResponse response(Flux<String> frames) {
        return ClientResponse.create(HttpStatus.OK).header("Content-Type","text/event-stream")
                .body(frames.map(text->DefaultDataBufferFactory.sharedInstance.wrap(text.getBytes(StandardCharsets.UTF_8)))).build();
    }

    private static AiGateway gateway(WebClient client,Duration connect,Duration idle) {
        return new AiGateway(new MockEnvironment().withProperty("AI_BASE_URL","https://example.invalid/v1"),new ObjectMapper(),client,connect,idle);
    }

    @Test void openAiSseTransportDecodesSplitUtf8AndUsesNonEmptyFallbackCredentials() throws Exception {
        AtomicReference<ClientRequest> request=new AtomicReference<>();
        ObjectMapper mapper=new ObjectMapper();
        StringBuilder response=new StringBuilder();
        for(String content:List.of("你", "好")) response.append("data: ").append(mapper.writeValueAsString(Map.of("choices",List.of(Map.of("delta",Map.of("content",content)))))).append("\n\n");
        response.append("data: [DONE]\n\n");
        List<byte[]> wireFragments=new ArrayList<>();
        for(byte value:response.toString().getBytes(StandardCharsets.UTF_8))wireFragments.add(new byte[]{value});
        WebClient client=WebClient.builder().exchangeFunction(outgoing->{
            request.set(outgoing);
            return Mono.just(ClientResponse.create(HttpStatus.OK).header("Content-Type","text/event-stream; charset=utf-8")
                    .body(Flux.fromIterable(wireFragments).map(DefaultDataBufferFactory.sharedInstance::wrap)).build());
        }).build();
        MockEnvironment env=new MockEnvironment().withProperty("app.ai-enabled","true").withProperty("AI_API_KEY","")
                .withProperty("DEEPSEEK_API_KEY","fallback-key").withProperty("AI_BASE_URL","https://example.invalid/v1").withProperty("AI_MODEL","test");
        AiGateway gateway=new AiGateway(env,mapper,client);
        assertTrue(gateway.enabled());
        List<JsonNode> fragments=gateway.stream(List.of(Map.of("role","user","content","你好")),null).collectList().block(Duration.ofSeconds(3));
        assertNotNull(fragments);
        assertEquals(List.of("你","好"),fragments.stream().map(node->node.path("content").asText()).toList());
        assertEquals("Bearer fallback-key",request.get().headers().getFirst("Authorization"));
        assertEquals("https://example.invalid/v1/chat/completions",request.get().url().toString());
    }

    @Test void malformedJsonCommentsAndDoneMarkersDoNotDiscardFollowingValidDataLines() {
        WebClient client=WebClient.builder().exchangeFunction(request->Mono.just(response(Flux.just(
                ": keep-alive\ndata: invalid json\ndata: [DONE]\ndata: {\"error\":{\"message\":\"ignored invalid delta\"}}\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"仍可回复\"}}]}\n")))).build();
        List<JsonNode> result=gateway(client,Duration.ofSeconds(2),Duration.ofSeconds(1)).stream(List.of(),null).collectList().block(Duration.ofSeconds(3));
        assertNotNull(result);assertEquals(1,result.size());assertEquals("仍可回复",result.get(0).path("content").asText());
    }

    @Test void waitingForResponseHeadersUsesTheLongerConnectBudget() {
        WebClient client=WebClient.builder().exchangeFunction(request->Mono.delay(Duration.ofMillis(120)).thenReturn(response(Flux.just(
                "data: {\"choices\":[{\"delta\":{\"content\":\"已连接\"}}]}\n")))).build();
        List<JsonNode> result=gateway(client,Duration.ofSeconds(2),Duration.ofMillis(60)).stream(List.of(),null).collectList().block(Duration.ofSeconds(3));
        assertNotNull(result);assertEquals("已连接",result.get(0).path("content").asText());
    }

    @Test void bodyIdleBudgetStartsAsSoonAsHeadersArrive() {
        WebClient client=WebClient.builder().exchangeFunction(request->Mono.just(response(Flux.never()))).build();
        IllegalStateException error=assertThrows(IllegalStateException.class,()->gateway(client,Duration.ofSeconds(2),Duration.ofMillis(60)).stream(List.of(),null).collectList().block(Duration.ofSeconds(3)));
        assertTrue(error.getMessage().contains("响应中断"));
    }

    @Test void rawKeepAliveBytesResetIdleTimeoutWithoutAWholeStreamDeadline() {
        List<String> frames=new ArrayList<>();for(int i=0;i<8;i++)frames.add(": heartbeat\n");
        frames.add("data: {\"choices\":[{\"delta\":{\"content\":\"还在连接\"}}]}\n");
        WebClient client=WebClient.builder().exchangeFunction(request->Mono.just(response(Flux.fromIterable(frames).delayElements(Duration.ofMillis(30))))).build();
        List<JsonNode> result=gateway(client,Duration.ofMillis(100),Duration.ofMillis(150)).stream(List.of(),null).collectList().block(Duration.ofSeconds(3));
        assertNotNull(result);assertEquals("还在连接",result.get(0).path("content").asText());
    }

    @Test void connectionTimeoutBeforeHeadersHasItsOwnError() {
        WebClient client=WebClient.builder().exchangeFunction(request->Mono.never()).build();
        IllegalStateException error=assertThrows(IllegalStateException.class,()->gateway(client,Duration.ofMillis(60),Duration.ofSeconds(2)).stream(List.of(),null).collectList().block(Duration.ofSeconds(3)));
        assertTrue(error.getMessage().contains("连接超时"));
    }
}
