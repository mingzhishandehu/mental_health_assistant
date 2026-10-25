package org.example.aispingboot.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.util.List;
import java.util.Set;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

class RagTextProcessingTest {
    @ParameterizedTest
    @MethodSource("legacyCleanupCases")
    void preservesOriginalCleanupCases(String input, String expected) {
        assertEquals(expected, RagService.plainText(input));
    }

    static Stream<Arguments> legacyCleanupCases() {
        return Stream.of(
                Arguments.of("<p>第一段</p><p>第二段</p>", "第一段\n\n第二段"),
                Arguments.of("<p>a<strong>重点</strong>b<em>强调</em>c</p>", "a重点b强调c"),
                Arguments.of("<p>前</p><mp-common-video>x</mp-common-video><p>后</p>", "前\n\nx\n\n后"),
                Arguments.of("<h2>先允许自己感到焦虑</h2><p>正文</p>", "## 先允许自己感到焦虑\n\n正文"),
                Arguments.of("<h2><strong>重点</strong>标题</h2>", "## 重点标题"),
                Arguments.of("## 时长：20 分钟或 90 分钟\n\n正文", "## 时长：20 分钟或 90 分钟\n\n正文"),
                Arguments.of("<p>a&nbsp;b &amp; c&ldquo;引号&rdquo;</p>", "a b & c“引号”"),
                Arguments.of("<p>前</p><script>alert(1)</script><style>.a{}</style><p>后</p>", "前\n\n后"),
                Arguments.of("<p>前</p><!-- 这是注释 --><p>后</p>", "前\n\n后"),
                Arguments.of("<p>a</p>\n\n\n\n<p>b</p>", "a\n\nb"),
                Arguments.of("## 标题\n\n这是**重点**内容", "## 标题\n\n这是重点内容"));
    }

    @Test
    void reportsUnknownTagsWithoutReportingKnownBlocksAndCountsRemainingTags() {
        var report = new RagService.CleanupReport();
        RagService.plainText("<div><p>a</p><ul><li>b</li></ul><figure>c</figure><img src='x'></div>", report);
        assertTrue(report.unknownTags.isEmpty());
        RagService.plainText("<p>前</p><mp-common-video>x</mp-common-video><p>后</p>", report);
        assertEquals(Set.of("mp-common-video"), report.unknownTags);
        assertEquals(0, report.leftoverTags);
        String text = RagService.plainText("<div><h2>标题</h2><p>正文<strong>重点</strong></p><ul><li>一</li><li>二</li></ul></div>", report);
        assertFalse(text.matches("(?s).*<[^>]+>.*"));
        assertEquals(0, report.leftoverTags);
    }

    @Test
    void headingSplittingIsOptionalAndDoesNotCarryOverlapAcrossTopics() {
        String content = "## 第一节\n\n" + "A".repeat(30) + "\n\n## 第二节\n\n" + "B".repeat(30);
        assertEquals(1, RagService.splitText(content).size());
        List<String> byHeading = RagService.splitText(content, 400, 80, true);
        assertEquals(2, byHeading.size());
        assertTrue(byHeading.get(0).startsWith("## 第一节"));
        assertEquals("## 第二节", byHeading.get(1).split("\n\n")[0]);
        assertEquals(1, RagService.splitText("#话题标签\n\n" + "正文".repeat(10), 400, 80, true).size());
    }

    @Test
    void chunkLimitsAndOverlapHoldAcrossManyParagraphsAndExtremeOptions() {
        String content = IntStream.range(0, 30).mapToObj(i -> "第" + i + "段：" + "内容".repeat(20))
                .collect(java.util.stream.Collectors.joining("\n\n"));
        List<String> chunks = RagService.splitText(content);
        assertTrue(chunks.size() > 1);
        assertTrue(chunks.stream().allMatch(chunk -> chunk.length() <= 400));
        for (int i = 1; i < chunks.size(); i++) assertTrue(chunks.get(i - 1).contains(chunks.get(i).split("\n\n")[0]));
        assertTrue(RagService.splitText(content, 100, 999, false).stream().allMatch(chunk -> chunk.length() <= 100));
        assertTrue(RagService.splitText(content, 1, 0, false).stream().allMatch(chunk -> chunk.length() <= 50));
        assertEquals(List.of("很短的一段话。"), RagService.splitText("很短的一段话。"));
        List<String> noPunctuation = RagService.splitText("焦虑".repeat(500));
        assertEquals(3, noPunctuation.size());
        assertEquals(400, noPunctuation.stream().mapToInt(String::length).max().orElseThrow());
    }

    @Test
    void stripsCommentsAndActiveContentWithoutBreakingInlineWords() {
        assertEquals("前失眠后", RagService.plainText("前<strong>失</strong>眠<!-- hidden > do not index -->后"
                + "<script>doNotIndex()</script><style>.hidden{display:none}</style>"));
    }

    @Test
    void preservesHeadingAndUnknownBlockBoundariesAndRemovesMarkdownEmphasis() {
        String html = "<h2>睡眠<strong>建议</strong></h2><custom-block>**放松**</custom-block>"
                + "<p>失<em>眠</em>&nbsp;&amp; *呼吸*</p>";
        assertEquals("## 睡眠建议\n\n放松\n\n失眠 & 呼吸", RagService.plainText(html));
    }

    @Test
    void keepsWholeParagraphsRatherThanCuttingAParagraphToFillTheFirstChunk() {
        String first = "甲".repeat(120);
        String second = "乙".repeat(290);
        assertEquals(List.of(first, "甲".repeat(80) + "\n\n" + second), RagService.splitText(first + "\n\n" + second));
    }

    @Test
    void overlapsACompleteShortParagraphWhenItFits() {
        String first = "甲".repeat(300);
        String lastParagraph = "乙".repeat(50);
        String next = "丙".repeat(100);
        assertEquals(List.of(first + "\n\n" + lastParagraph, lastParagraph + "\n\n" + next),
                RagService.splitText(first + "\n\n" + lastParagraph + "\n\n" + next));
    }

    @Test
    void splitsLongParagraphsAtSentenceBoundariesAndBoundsUnbrokenText() {
        String first = "甲".repeat(260) + "。";
        String second = "乙".repeat(260) + "。";
        assertEquals(List.of(first, "甲".repeat(79) + "。\n\n" + second), RagService.splitText(first + second));
        List<String> hardSplit = RagService.splitText("长".repeat(900));
        assertEquals(List.of(400, 400, 182), hardSplit.stream().map(String::length).toList());
        assertTrue(RagService.splitText(" \n\n ").isEmpty());
    }
}
