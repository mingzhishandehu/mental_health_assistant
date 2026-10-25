package org.example.aispingboot.service;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** Converts uploaded knowledge sources to plain text without evaluating active content. */
@Component
public class KnowledgeFileParser {
    private static final int MAX_EXTRACTED_CHARS = 2_000_000;
    private static final int MAX_DOCUMENT_XML_BYTES = 24 * 1024 * 1024;
    private static final String WORD_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static final Set<String> WORD_CONTAINERS = Set.of("document", "body", "r", "hyperlink", "tbl", "tr", "tc",
            "sdt", "sdtContent", "customXml", "ins", "moveFromRangeEnd", "moveFromRangeStart", "moveTo", "moveToRangeEnd",
            "moveToRangeStart", "object", "smartTag", "drawing", "pict", "txbxContent");

    public static String extension(String originalName) {
        int dot = originalName.lastIndexOf('.');
        return dot < 0 ? "" : originalName.substring(dot).toLowerCase(Locale.ROOT);
    }

    public static boolean supported(String originalName) {
        return switch (extension(originalName)) {
            case ".pdf", ".docx", ".txt" -> true;
            default -> false;
        };
    }

    public String parse(Path file, String originalName) throws Exception {
        ParsedFile parsed = inspect(file, originalName);
        if (parsed.length() < 10) {
            throw new IOException("文档只解析出 " + parsed.length() + " 个字符；扫描件或缺少文字映射的 PDF 请先做 OCR");
        }
        return parsed.text();
    }

    public ParsedFile inspect(Path file, String originalName) throws Exception {
        Extracted source = switch (extension(originalName)) {
            case ".pdf" -> pdf(file);
            case ".docx" -> new Extracted(docx(file), null);
            case ".txt" -> new Extracted(Files.readString(file, StandardCharsets.UTF_8), null);
            default -> throw new IOException("只支持 .pdf / .docx / .txt 文件");
        };
        String raw = source.text();
        if (raw.length() > MAX_EXTRACTED_CHARS) throw new IOException("文档文字过多，请拆分后上传");
        String normalized = raw.replace("\r\n", "\n").replace('\r', '\n')
                .replaceAll("[\\t ]+", " ").replaceAll("\\n{3,}", "\n\n").trim();
        List<String> warnings = new ArrayList<>();
        if (source.pages() != null && source.pages() > 1 && raw.trim().length() < 50) {
            warnings.add(source.pages() + " 页的 PDF 却只提取到几个字符，优先怀疑字体或扫描件问题");
        }
        if (normalized.length() < 50) warnings.add("只提取到 " + normalized.length()
                + " 个字符。如果这份文档本身内容不少，常见原因是中文 PDF 字体缺少 ToUnicode 映射、或它是扫描件 —— 这两种情况需要走 OCR，常规提取拿不到文字。");
        return new ParsedFile(extension(originalName).substring(1), normalized, normalized.length(), source.pages(), List.copyOf(warnings));
    }

    private Extracted pdf(Path path) throws IOException {
        try (PDDocument document = Loader.loadPDF(path.toFile())) {
            PDFTextStripper stripper = new PDFTextStripper();
            StringBuilder text = new StringBuilder();
            // Bound extracted text even when a small compressed PDF expands into many pages.
            for (int page = 1; page <= document.getNumberOfPages(); page++) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("文档解析已取消");
                stripper.setStartPage(page);
                stripper.setEndPage(page);
                text.append(stripper.getText(document)).append('\n');
                if (text.length() > MAX_EXTRACTED_CHARS) throw new IOException("PDF 文字过多，请拆分后上传");
            }
            return new Extracted(text.toString(), document.getNumberOfPages());
        }
    }

    private String docx(Path path) throws Exception {
        // Read only the main document, never extract archive paths to disk.
        try (ZipFile zip = new ZipFile(path.toFile())) {
            ZipEntry entry = zip.getEntry("word/document.xml");
            if (entry == null || entry.isDirectory()) throw new IOException("不是有效的 Word 文档");
            byte[] bytes;
            try (var input = zip.getInputStream(entry)) {
                bytes = input.readNBytes(MAX_DOCUMENT_XML_BYTES + 1);
            }
            if (bytes.length > MAX_DOCUMENT_XML_BYTES) throw new IOException("Word 文档解压内容过大");
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
            factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            factory.setAttribute("http://www.oracle.com/xml/jaxp/properties/maxElementDepth", 128);
            factory.setXIncludeAware(false);
            factory.setExpandEntityReferences(false);
            var document = factory.newDocumentBuilder().parse(new ByteArrayInputStream(bytes));
            StringBuilder result = new StringBuilder();
            new WordTextReader().append(document.getDocumentElement(), result);
            return result.toString();
        }
    }

    private static final class WordTextReader {
        private final StringBuilder deletedParagraph = new StringBuilder();

        void append(Node node, StringBuilder output) throws IOException {
            if (output.length() + deletedParagraph.length() > MAX_EXTRACTED_CHARS) throw new IOException("Word 文字过多，请拆分后上传");
            if (node.getNodeType() != Node.ELEMENT_NODE) return;
            String name = node.getLocalName();
            if (WORD_NAMESPACE.equals(node.getNamespaceURI())) {
                switch (name) {
                    case "t" -> { output.append(node.getTextContent()); return; }
                    case "tab" -> { output.append('\t'); return; }
                    case "noBreakHyphen" -> { output.append('\u2011'); return; }
                    case "softHyphen" -> { output.append('\u00ad'); return; }
                    case "p" -> {
                        StringBuilder paragraph = new StringBuilder();
                        children(node, paragraph);
                        if (child(child(child(node, "pPr"), "rPr"), "del") != null) {
                            deletedParagraph.append(paragraph);
                        } else {
                            output.append(deletedParagraph).append(paragraph).append("\n\n");
                            deletedParagraph.setLength(0);
                        }
                        return;
                    }
                    case "tr" -> { if (child(child(node, "trPr"), "del") != null) return; }
                    default -> { if (!WORD_CONTAINERS.contains(name)) return; }
                }
            } else if ("http://schemas.openxmlformats.org/markup-compatibility/2006".equals(node.getNamespaceURI())
                    && "AlternateContent".equals(name)) {
                NodeList branches = node.getChildNodes();
                for (int i = 0; i < branches.getLength(); i++) {
                    Node branch = branches.item(i);
                    if ("Fallback".equals(branch.getLocalName())) children(branch, output);
                }
                return;
            } else if (!"urn:schemas-microsoft-com:vml".equals(node.getNamespaceURI())
                    || !Set.of("roundrect", "shape", "textbox", "group", "rect").contains(name)) {
                return;
            }
            children(node, output);
        }

        private void children(Node node, StringBuilder output) throws IOException {
            NodeList children = node.getChildNodes();
            for (int i = 0; i < children.getLength(); i++) append(children.item(i), output);
        }

        private static Node child(Node parent, String name) {
            if (parent == null) return null;
            NodeList nodes = parent.getChildNodes();
            for (int i = 0; i < nodes.getLength(); i++) {
                Node node = nodes.item(i);
                if (WORD_NAMESPACE.equals(node.getNamespaceURI()) && name.equals(node.getLocalName())) return node;
            }
            return null;
        }
    }

    private record Extracted(String text, Integer pages) {}
    public record ParsedFile(String format, String text, int length, Integer pages, List<String> warnings) {}
}
