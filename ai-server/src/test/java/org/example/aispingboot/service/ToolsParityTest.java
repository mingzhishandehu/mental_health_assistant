package org.example.aispingboot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ToolsParityTest {
    private final MemoryService memory=mock(MemoryService.class);
    private final Clock clock=Clock.fixed(Instant.parse("2026-10-15T07:10:20Z"),ZoneId.of("Asia/Shanghai"));

    private ChatTools tools(HttpStatus status,String json) {
        WebClient client=WebClient.builder().baseUrl("https://wttr.in").exchangeFunction(request->Mono.just(ClientResponse.create(status)
                .header("Content-Type","application/json").body(json).build())).build();
        return new ChatTools(memory,new ObjectMapper(),clock,client);
    }

    private static void value(String expression,String expected) {
        assertEquals(0,new BigDecimal(expected).compareTo(ChatTools.calculate(expression)),expression);
    }

    @Test void fourArithmeticOperations() {
        value("1+2","3");value("10-3","7");value("6*7","42");value("15/4","3.75");
    }
    @Test void multiplicationDivisionAndParenthesesHaveTheirOriginalPrecedence() {
        value("2+3*4","14");value("(2+3)*4","20");value("100/4/5","5");value("1+2*3-4/2","5");
    }
    @Test void unarySigns() {
        value("-5","-5");value("3*-2","-6");value("-(2+3)","-5");value("--5","5");value("+7","7");
    }
    @Test void modulo() { value("10%3","1");value("17%5","2");value("-10%3","-1"); }
    @Test void floatingPointNoiseIsRoundedToTwelveSignificantDigits() {
        value("0.1+0.2","0.3");value("1.1*3","3.3");value("1/3","0.333333333333");
    }
    @Test void fullWidthAndMathematicalSymbolsAndOrdinaryWhitespace() {
        value("（2＋3）×4","20");value("10 ÷ 4","2.5");value("  1  +  2  ","3");
        value("2✕3","6");value("2X3","6");value("2x3","6");value("5—2","3");value("5–2","3");value("5－2","3");value("10％3","1");
    }
    @Test void realWorldExpressions() {
        value("(120+35)*0.8","124");value("218*0.15","32.7");value("1500/30","50");
    }
    @Test void zeroDivisorsReturnSpecificHumanReadableErrors() {
        assertTrue(assertThrows(ArithmeticException.class,()->ChatTools.calculate("1/0")).getMessage().contains("除数不能为 0"));
        assertTrue(assertThrows(ArithmeticException.class,()->ChatTools.calculate("5%(2-2)")).getMessage().contains("不能为 0"));
    }
    @Test void unmatchedParentheses() {
        assertTrue(assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("(1+2")).getMessage().contains("括号不匹配"));
        assertTrue(assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("1+2)")).getMessage().contains("多余的内容"));
    }
    @Test void emptyExpressions() {
        assertTrue(assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("   ")).getMessage().contains("空的"));
    }
    @Test void spacesInsideNumbersNeverSilentlyChangeTheExpression() {
        assertTrue(assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("1+2 3")).getMessage().contains("空格"));
    }
    @Test void expressionInputsCannotExecuteCode() {
        for(String text:List.of("process.exit(1)","require(\"fs\")","1;console.log(2)","[1,2].length","globalThis","1+\"a\""))
            assertTrue(assertThrows(IllegalArgumentException.class,()->ChatTools.calculate(text)).getMessage().contains("不支持的字符"),text);
    }
    @Test void deeplyNestedAndLongExpressionsRemainSafeWithoutArtificialLegacyRegressions() {
        value("(".repeat(2000)+"1"+")".repeat(2000),"1");
        value("1+".repeat(1000)+"1","1001");
        assertThrows(IllegalArgumentException.class,()->ChatTools.calculate("9".repeat(500)));
    }
    @Test void timeToolUsesOriginalTwoLineClockAndAcceptsSingleDigitMonthsAndDays() {
        ChatTools tools=tools(HttpStatus.OK,"{}");
        assertEquals("现在：2026-10-15 15:10:20\n星期：星期四",tools.execute("get_current_time","",3L));
        assertEquals("2026-1-2 是星期五，距今已过去 286 天",tools.execute("get_current_time","{\"date\":\"2026-1-2\"}",3L));
        assertEquals("2026-10-15 是星期四，就是今天",tools.execute("get_current_time","{\"date\":\"2026-10-15\"}",3L));
        assertEquals("2026-10-16 是星期五，距今还有 1 天",tools.execute("get_current_time","{\"date\":\"2026-10-16\"}",3L));
    }
    @Test void invalidDatesExplainFormatAndImpossibleDaysSeparately() {
        ChatTools tools=tools(HttpStatus.OK,"{}");
        assertEquals("看不懂日期「下周三」，请用 YYYY-MM-DD 格式（例如 2026-12-31）。",tools.execute("get_current_time","{\"date\":\"下周三\"}",3L));
        assertEquals("「2026-2-30」不是一个真实存在的日期，请检查月份和日期。",tools.execute("get_current_time","{\"date\":\"2026-2-30\"}",3L));
    }
    @Test void registryChecksUnknownNamesBeforeArgumentsAndAcceptsPrimitiveJsonAsNoArguments() {
        ChatTools tools=tools(HttpStatus.OK,"{}");
        assertEquals("没有名为「unknown」的工具。",tools.execute("unknown","broken",3L));
        assertEquals("调用「calculate」失败：参数格式不正确。",tools.execute("calculate","broken",3L));
        for(String raw:List.of("","null","7","[]","true","{}"))assertEquals("没有给出要计算的算式。",tools.execute("calculate",raw,3L));
        assertEquals("算不了「1/0」：除数不能为 0",tools.execute("calculate","{\"expression\":\"1/0\"}",3L));
        assertEquals("123 = 123",tools.execute("calculate","{\"expression\":123}",3L));
    }
    @Test void recallUsesOnlyTheAuthenticatedUserAndTheOriginalCategoryText() {
        ChatTools tools=tools(HttpStatus.OK,"{}");when(memory.recallForTool(3L,"goal")).thenReturn("计划记录");
        assertEquals("计划记录",tools.execute("recall_user_memory","{\"category\":\" goal \"}",3L));
        verify(memory).recallForTool(3L,"goal");
        when(memory.recallForTool(3L,"")).thenThrow(new IllegalStateException());
        assertEquals("调用「recall_user_memory」时出错了，没能取到信息。",tools.execute("recall_user_memory","{}",3L));
    }
    @Test void weatherIncludesWindAndClampsTheOriginalForecastCount() {
        ChatTools tools=tools(HttpStatus.OK,"{\"current_condition\":[{\"temp_C\":\"20\",\"FeelsLikeC\":\"19\",\"humidity\":\"40\",\"windspeedKmph\":\"12\",\"weatherDesc\":[{\"value\":\"Clear\"}]}],\"weather\":[{\"date\":\"2026-10-15\",\"mintempC\":\"10\",\"maxtempC\":\"21\"},{\"date\":\"2026-10-16\",\"mintempC\":\"11\",\"maxtempC\":\"22\"},{\"date\":\"2026-10-17\",\"mintempC\":\"12\",\"maxtempC\":\"23\"}]}");
        assertEquals("【北京】Clear\n  气温 20°C（体感 19°C），湿度 40%，风速 12 km/h\n  2026-10-15：10~21°C",tools.execute("get_weather","{\"city\":\"北京\"}",3L));
        assertEquals(5,tools.execute("get_weather","{\"city\":\"北京\",\"days\":99}",3L).lines().count());
        assertEquals(3,tools.execute("get_weather","{\"city\":\"北京\",\"days\":0}",3L).lines().count());
    }
    @Test void weatherReportsMissingCityMissingDataAndHttpFailures() {
        assertEquals("没有指定要查的城市。",tools(HttpStatus.OK,"{}").execute("get_weather","{}",3L));
        assertEquals("「北京」没有返回天气数据。",tools(HttpStatus.OK,"{}").execute("get_weather","{\"city\":\"北京\"}",3L));
        assertEquals("没查到「北京」的天气（HTTP 404），可能是城市名写错了。",tools(HttpStatus.NOT_FOUND,"{}").execute("get_weather","{\"city\":\"北京\"}",3L));
    }
    @Test void modelReceivesTheCompleteFourOriginalToolDescriptions() {
        List<Map<String,Object>> definitions=tools(HttpStatus.OK,"{}").definitions();assertEquals(4,definitions.size());
        String text=definitions.toString();
        assertTrue(text.contains("如果用户只是在聊当下的感受，不要调用"));
        assertTrue(text.contains("不确定该归哪一类时就不要传"));
        assertTrue(text.contains("能一眼看出的简单运算不必调用"));
    }
}
