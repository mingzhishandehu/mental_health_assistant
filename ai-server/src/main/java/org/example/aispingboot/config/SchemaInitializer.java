package org.example.aispingboot.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import javax.sql.DataSource;
import java.sql.Connection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Component
@Order(-100)
public class SchemaInitializer implements CommandLineRunner {
    private static final Pattern CREATE_TABLE = Pattern.compile("(?i)^CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+`?([a-zA-Z_][a-zA-Z0-9_]*)`?\\s*\\(");
    private static final Pattern CATEGORY_SEED = Pattern.compile("(?i)^INSERT\\s+INTO\\s+`?knowledge_category`?\\s*\\(");
    private final DataSource dataSource;
    private final JdbcTemplate jdbc;
    private final boolean enabled;

    public SchemaInitializer(DataSource dataSource, JdbcTemplate jdbc,
                             @Value("${app.schema-upgrade:true}") boolean enabled) {
        this.dataSource = dataSource; this.jdbc = jdbc; this.enabled = enabled;
    }

    @Override
    public void run(String... args) throws Exception {
        if (!enabled) {
            List<String> required = new ArrayList<>();
            required.addAll(readStatements(new ClassPathResource("db/schema.sql")));
            required.addAll(readStatements(new ClassPathResource("db/chat-trace.sql")));
            List<String> missing = new ArrayList<>();
            try (Connection connection = dataSource.getConnection()) {
                for (String statement : required) {
                    Matcher table = CREATE_TABLE.matcher(statement);
                    if (table.find() && !tableExists(connection, table.group(1))) missing.add(table.group(1));
                }
            }
            if (!missing.isEmpty()) throw new IllegalStateException("数据库缺少必要数据表：" + String.join(", ", missing) + "；请先执行 SQL 初始化或启用 AUTO_MIGRATE");
            try (Connection connection = dataSource.getConnection();
                 var endDate = connection.getMetaData().getColumns(connection.getCatalog(), null, "crisis_alert", "mood_week_end");
                 var session = connection.getMetaData().getColumns(connection.getCatalog(), null, "crisis_alert", "session_id")) {
                if (!endDate.next() || !session.next() || session.getInt("NULLABLE") != java.sql.DatabaseMetaData.columnNullable) {
                    throw new IllegalStateException("请按部署手册升级 crisis_alert，或启用 AUTO_MIGRATE");
                }
            }
            return;
        }
        // 每张表独立检查，让已有部分表的数据库也能补齐结构。
        List<String> schema = readStatements(new ClassPathResource("db/schema.sql"));
        Set<String> created = createMissingTables(schema);
        createMissingTables(readStatements(new ClassPathResource("db/chat-trace.sql")));
        // 仅给本次新建的分类表初始化；已有分类名称/排序均由业务管理。
        if (created.contains("knowledge_category")) {
            for (String statement : schema) {
                if (CATEGORY_SEED.matcher(statement).find()) jdbc.execute(statement);
            }
        }
        ensureColumn("user", "security_question", "VARCHAR(200) NULL");
        ensureColumn("user", "security_answer", "VARCHAR(255) NULL");
        ensureColumn("user", "is_super_admin", "TINYINT NOT NULL DEFAULT 0");
        ensureColumn("crisis_alert", "handle_note", "TEXT NULL");
        ensureColumn("crisis_alert", "referral", "VARCHAR(255) NULL");
        ensureColumn("crisis_alert", "escalated_from", "VARCHAR(16) NULL");
        ensureColumn("crisis_alert", "escalated_at", "DATETIME NULL");
        ensureColumn("crisis_alert", "due_at", "DATETIME NULL");
        ensureColumn("crisis_alert", "detection_mode", "VARCHAR(16) NOT NULL DEFAULT 'model'");
        ensureColumn("crisis_alert", "mood_week_end", "DATE NULL");
        try (Connection connection = dataSource.getConnection();
             var column = connection.getMetaData().getColumns(connection.getCatalog(), null, "crisis_alert", "session_id")) {
            if (column.next() && column.getInt("NULLABLE") == java.sql.DatabaseMetaData.columnNoNulls) {
                jdbc.execute("ALTER TABLE crisis_alert MODIFY COLUMN session_id BIGINT NULL");
            }
        }
        jdbc.update("UPDATE crisis_alert SET level=CASE WHEN level='high' THEN 'crisis' WHEN level='medium' THEN 'alert' ELSE level END WHERE level IN ('high','medium')");
        jdbc.update("UPDATE crisis_alert SET due_at=DATE_ADD(created_at, INTERVAL (CASE WHEN level='crisis' THEN 30 WHEN level='alert' THEN 1440 ELSE 4320 END) MINUTE) WHERE due_at IS NULL AND status='pending' AND detection_mode<>'weekly_mood'");
    }

    private Set<String> createMissingTables(List<String> statements) throws Exception {
        Set<String> created = new HashSet<>();
        for (String statement : statements) {
            Matcher table = CREATE_TABLE.matcher(statement);
            if (!table.find()) continue;
            String name = table.group(1);
            boolean exists;
            try (Connection connection = dataSource.getConnection()) {
                exists = tableExists(connection, name);
            }
            if (!exists) {
                jdbc.execute(statement);
                created.add(name);
            }
        }
        return created;
    }

    private List<String> readStatements(Resource resource) throws Exception {
        try (var input = resource.getInputStream()) {
            return splitStatements(new String(input.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    /** 只分隔引号和注释之外的分号，兼容列注释中出现分号。 */
    static List<String> splitStatements(String sql) {
        List<String> statements = new ArrayList<>();
        StringBuilder statement = new StringBuilder();
        char quote = 0;
        boolean lineComment = false;
        boolean blockComment = false;
        for (int i = 0; i < sql.length(); i++) {
            char current = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : 0;
            if (lineComment) {
                if (current == '\n') { lineComment = false; statement.append('\n'); }
                continue;
            }
            if (blockComment) {
                if (current == '*' && next == '/') { blockComment = false; statement.append(' '); i++; }
                continue;
            }
            if (quote != 0) {
                statement.append(current);
                if (current == '\\' && next != 0) { statement.append(next); i++; }
                else if (current == quote) {
                    if (next == quote) { statement.append(next); i++; }
                    else quote = 0;
                }
                continue;
            }
            if (current == '-' && next == '-' || current == '#') {
                lineComment = true;
                if (current == '-') i++;
            } else if (current == '/' && next == '*') {
                blockComment = true;
                i++;
            } else if (current == '\'' || current == '"' || current == '`') {
                quote = current;
                statement.append(current);
            } else if (current == ';') {
                if (!statement.toString().isBlank()) statements.add(statement.toString().trim());
                statement.setLength(0);
            } else {
                statement.append(current);
            }
        }
        if (!statement.toString().isBlank()) statements.add(statement.toString().trim());
        return statements;
    }

    private boolean tableExists(Connection connection, String table) throws Exception {
        try (var tables = connection.getMetaData().getTables(connection.getCatalog(), null, table, new String[]{"TABLE"})) {
            while (tables.next()) {
                if (table.equalsIgnoreCase(tables.getString("TABLE_NAME"))) return true;
            }
            return false;
        }
    }

    private void ensureColumn(String table, String column, String definition) throws Exception {
        try (Connection connection = dataSource.getConnection()) {
            if (!tableExists(connection, table)) return;
            try (var columns = connection.getMetaData().getColumns(connection.getCatalog(), null, table, column)) {
                while (columns.next()) {
                    if (table.equalsIgnoreCase(columns.getString("TABLE_NAME"))
                            && column.equalsIgnoreCase(columns.getString("COLUMN_NAME"))) return;
                }
            }
        }
        jdbc.execute("ALTER TABLE `" + table + "` ADD COLUMN `" + column + "` " + definition);
    }
}

