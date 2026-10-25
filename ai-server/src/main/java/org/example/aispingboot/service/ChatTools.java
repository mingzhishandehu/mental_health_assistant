package org.example.aispingboot.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.reactive.function.client.WebClientResponseException;
import org.springframework.web.reactive.function.client.WebClient;

import java.math.BigDecimal;
import java.math.MathContext;
import java.time.Duration;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;

@Service
public class ChatTools {
    private final MemoryService memory;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final WebClient weatherClient;

    @Autowired
    public ChatTools(MemoryService memory, ObjectMapper mapper) {
        this(memory,mapper,Clock.systemDefaultZone(),WebClient.create("https://wttr.in"));
    }

    ChatTools(MemoryService memory,ObjectMapper mapper,Clock clock,WebClient weatherClient) {
        this.memory=memory;this.mapper=mapper;this.clock=clock;this.weatherClient=weatherClient;
    }

    public List<Map<String,Object>> definitions() {
        return List.of(
                Map.of("type","function","function",Map.of("name","recall_user_memory","description","查询系统此前记录下来的关于这位用户的信息。覆盖：身份背景、重要的人、目标与计划、反复出现的困扰、稳定偏好，以及最近提到过的事。当用户问及\"我以前说过什么\"\"你还记得吗\"\"我叫什么\"\"我之前提到过的…\"，或需要确认某个既往事实时使用。如果用户只是在聊当下的感受，不要调用 —— 上下文里已经有你需要的背景了。","parameters",Map.of("type","object","properties",Map.of("category",Map.of("type","string","enum",List.of("fact","relationship","goal","concern","preference"),"description","只查某一类，留空则返回全部。可选值：fact（身份背景）、relationship（重要的人）、goal（目标与计划）、concern（反复出现的困扰）、preference（稳定偏好）。**不确定该归哪一类时就不要传** —— 类别猜错会漏掉真正想问的信息，不传的话一次就能拿到全部。"))))),
                Map.of("type","function","function",Map.of("name","get_current_time","description","查询当前的日期、星期、时间，或者计算某个具体日期是星期几、距离今天还有多少天。当用户问\"今天几号\"\"现在几点\"\"这周几\"\"离某个日子还有多久\"，或者你需要知道当下的时间才能回应时使用（例如判断\"最近\"是多久之前）。","parameters",Map.of("type","object","properties",Map.of("date",Map.of("type","string","description","要查的具体日期，格式 YYYY-MM-DD。留空则返回当前时间。"))))),
                Map.of("type","function","function",Map.of("name","get_weather","description","查询某个城市当前的天气和气温，以及未来几天的高低温。当用户问及天气、气温、要不要带伞、适不适合出门或运动时使用。","parameters",Map.of("type","object","properties",Map.of("city",Map.of("type","string","description","城市名，中文优先，例如「北京」「上海」「成都」"),"days",Map.of("type","number","description","要预报的天数，1~3，默认 1（只看当前）")),"required",List.of("city")))),
                Map.of("type","function","function",Map.of("name","calculate","description","做数学计算，支持加减乘除、括号和取模。当回答需要精确的数值结果时使用 —— 尤其是多位数的运算，你心算容易出错。能一眼看出的简单运算不必调用。","parameters",Map.of("type","object","properties",Map.of("expression",Map.of("type","string","description","要计算的算式，例如 \"(120+35)*0.8\"、\"1500/30\"、\"218*0.15\"")),"required",List.of("expression"))))
        );
    }

    public String execute(String name, String arguments, long userId) {
        if(!List.of("recall_user_memory","get_current_time","get_weather","calculate").contains(name))return "没有名为「"+name+"」的工具。";
        JsonNode args;
        try { args = mapper.readTree(arguments == null || arguments.isBlank() ? "{}" : arguments); }
        catch (Exception ignored) { return "调用「" + name + "」失败：参数格式不正确。"; }
        if(args==null||!args.isContainerNode())args=mapper.createObjectNode();
        try {
            return switch (name) {
                case "recall_user_memory" -> memory.recallForTool(userId, textArgument(args,"category",false));
                case "get_current_time" -> currentTime(textArgument(args,"date",false));
                case "get_weather" -> weather(textArgument(args,"city",true),forecastDays(args.path("days")));
                case "calculate" -> {
                    String expression=textArgument(args,"expression",true);
                    if(expression.isEmpty())yield "没有给出要计算的算式。";
                    try{yield expression+" = "+calculate(expression).stripTrailingZeros().toPlainString();}
                    catch(RuntimeException error){yield "算不了「"+expression+"」："+error.getMessage();}
                }
                default -> "没有名为「" + name + "」的工具。";
            };
        } catch (RuntimeException exception) {
            return "调用「" + name + "」时出错了，没能取到信息。";
        }
    }

    private static String textArgument(JsonNode args,String name,boolean coerce) {
        JsonNode value=args.path(name);
        if(value.isMissingNode()||value.isNull())return "";
        if(!coerce&&!value.isTextual())return "";
        return value.isContainerNode()?(value.isArray()?"": "[object Object]"):value.asText().trim();
    }

    private static int forecastDays(JsonNode input) {
        double days;
        try{days=Double.parseDouble(input.asText());}catch(NumberFormatException ignored){days=1;}
        if(!Double.isFinite(days)||days==0)days=1;
        return (int)Math.min(3,Math.max(1,days));
    }

    private String currentTime(String target) {
        ZonedDateTime now = ZonedDateTime.now(clock);
        String[] weekdays={"星期一","星期二","星期三","星期四","星期五","星期六","星期日"};
        if(target.isBlank())return "现在："+now.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"))+"\n星期："+weekdays[now.getDayOfWeek().getValue()-1];
        if(!target.matches("\\d{4}-\\d{1,2}-\\d{1,2}"))return "看不懂日期「"+target+"」，请用 YYYY-MM-DD 格式（例如 2026-12-31）。";
        LocalDate date;
        try{String[] parts=target.split("-");int year=Integer.parseInt(parts[0]);if(year<100)throw new IllegalArgumentException();date=LocalDate.of(year,Integer.parseInt(parts[1]),Integer.parseInt(parts[2]));}
        catch(RuntimeException invalid){return "「"+target+"」不是一个真实存在的日期，请检查月份和日期。";}
        long days = ChronoUnit.DAYS.between(now.toLocalDate(), date);
        return target+" 是"+weekdays[date.getDayOfWeek().getValue()-1]+"，"+(days==0?"就是今天":days>0?"距今还有 "+days+" 天":"距今已过去 "+-days+" 天");
    }

    private String weather(String city,int days) {
        if(city.isBlank())return "没有指定要查的城市。";
        try{
            JsonNode data=weatherClient.get().uri(builder->builder.pathSegment(city).queryParam("format","j1").build()).retrieve()
                    .bodyToMono(JsonNode.class).timeout(Duration.ofSeconds(15)).block(Duration.ofSeconds(16));
            if(data==null||data.path("current_condition").isEmpty())return "「"+city+"」没有返回天气数据。";
            JsonNode current=data.path("current_condition").path(0);
            StringBuilder result=new StringBuilder("【"+city+"】"+current.path("weatherDesc").path(0).path("value").asText("")+"\n  气温 "+weatherValue(current,"temp_C")+"°C（体感 "+weatherValue(current,"FeelsLikeC")+"°C），湿度 "+weatherValue(current,"humidity")+"%，风速 "+weatherValue(current,"windspeedKmph")+" km/h");
            for(int i=0;i<Math.min(days,data.path("weather").size());i++){
                JsonNode forecast=data.path("weather").path(i);
                result.append("\n  ").append(weatherValue(forecast,"date")).append('：').append(weatherValue(forecast,"mintempC")).append('~').append(weatherValue(forecast,"maxtempC")).append("°C");
            }
            return result.toString();
        }catch(WebClientResponseException response){return "没查到「"+city+"」的天气（HTTP "+response.getStatusCode().value()+"），可能是城市名写错了。";}
        catch(RuntimeException failure){Throwable reason=reactor.core.Exceptions.unwrap(failure);if(reason.getCause()!=null)reason=reason.getCause();return "查询天气失败："+(reason.getMessage()==null?reason.getClass().getSimpleName():reason.getMessage());}
    }

    private static String weatherValue(JsonNode item,String field){JsonNode value=item.path(field);return value.isMissingNode()?"undefined":value.isNull()?"null":value.asText();}

    public static BigDecimal calculate(String expression) { return new Expression(expression).parse(); }

    /** Arithmetic operators only; this parser never evaluates program text. */
    private static final class Expression {
        private final String text;
        private int offset;
        Expression(String input) {
            if(input==null||input.isBlank())throw new IllegalArgumentException("算式是空的");
            if(input.matches("(?s).*\\d\\s+\\d.*"))throw new IllegalArgumentException("数字之间不要有空格，容易被看错");
            text=input.replace('（','(').replace('）',')').replaceAll("[×✕xX]","*").replace('÷','/').replace('＋','+').replaceAll("[－—–]","-").replace('％','%').replaceAll("\\s+","");
            for(int i=0;i<text.length();i++)if("0123456789.+-*/%()".indexOf(text.charAt(i))<0)throw new IllegalArgumentException("算式里出现了不支持的字符「"+text.charAt(i)+"」");
        }
        BigDecimal parse() {
            java.util.Deque<Double> values=new java.util.ArrayDeque<>();
            java.util.Deque<Character> operations=new java.util.ArrayDeque<>();
            boolean operand=true;
            while(offset<text.length()){
                char token=text.charAt(offset++);
                if(token>='0'&&token<='9'||token=='.'){
                    if(!operand)throw new IllegalArgumentException("算式里有多余的内容");
                    int start=offset-1;while(offset<text.length()&&(text.charAt(offset)>='0'&&text.charAt(offset)<='9'||text.charAt(offset)=='.'))offset++;
                    String number=text.substring(start,offset);double value;
                    try{value=Double.parseDouble(number);}catch(NumberFormatException invalid){throw new IllegalArgumentException("「"+number+"」不是合法的数字");}
                    if(!Double.isFinite(value))throw new IllegalArgumentException("看不懂「"+number+"」");
                    values.push(value);operand=false;
                }else if(token=='('){if(!operand)throw new IllegalArgumentException("算式里有多余的内容");operations.push(token);}
                else if(token==')'){
                    if(operand)throw new IllegalArgumentException("算式不完整");
                    while(!operations.isEmpty()&&operations.peek()!='(')apply(values,operations.pop());
                    if(operations.isEmpty())throw new IllegalArgumentException("算式里有多余的内容「)」");
                    operations.pop();operand=false;
                }else if(operand){if(token=='+'||token=='-')operations.push(token=='+'?'p':'n');else throw new IllegalArgumentException("算式不完整");}
                else{
                    while(!operations.isEmpty()&&operations.peek()!='('&&priority(operations.peek())>=priority(token))apply(values,operations.pop());
                    operations.push(token);operand=true;
                }
            }
            if(operand)throw new IllegalArgumentException("算式不完整");
            while(!operations.isEmpty()){char op=operations.pop();if(op=='(')throw new IllegalArgumentException("括号不匹配");apply(values,op);}
            double result=values.pop();if(!Double.isFinite(result))throw new IllegalArgumentException("计算结果不是有效数字");
            return BigDecimal.valueOf(result).round(new MathContext(12));
        }
        private static int priority(char op){return op=='p'||op=='n'?3:op=='*'||op=='/'||op=='%'?2:1;}
        private static void apply(java.util.Deque<Double> values,char op){
            if(values.isEmpty())throw new IllegalArgumentException("算式不完整");
            double right=values.pop();if(op=='p'||op=='n'){values.push(op=='n'?-right:right);return;}
            if(values.isEmpty())throw new IllegalArgumentException("算式不完整");
            double left=values.pop();
            if(right==0&&(op=='/'||op=='%'))throw new ArithmeticException(op=='/'?"除数不能为 0":"取模的除数不能为 0");
            values.push(switch(op){case '+'->left+right;case '-'->left-right;case '*'->left*right;case '/'->left/right;default->left%right;});
        }
    }
}
