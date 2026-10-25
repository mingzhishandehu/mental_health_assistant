package org.example.aispingboot.config;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class SchemaInitializerTest {
    @Test void disabledMigrationRefusesMissingTablesWithoutMutatingTheDatabase() throws Exception {
        DataSource source = mock(DataSource.class);
        Connection connection = mock(Connection.class);
        DatabaseMetaData metadata = mock(DatabaseMetaData.class);
        when(source.getConnection()).thenReturn(connection);
        when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getTables(any(), isNull(), anyString(), any(String[].class))).thenReturn(mock(ResultSet.class));
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        IllegalStateException failure = assertThrows(IllegalStateException.class, () -> new SchemaInitializer(source, jdbc, false).run());
        assertTrue(failure.getMessage().contains("user_memory"));
        verifyNoInteractions(jdbc);
    }

    @Test
    void sqlCommentsAndQuotedSemicolonsDoNotSplitStatements() {
        var statements = SchemaInitializer.splitStatements("-- ignored;\nCREATE TABLE IF NOT EXISTS `demo` (name varchar(80) COMMENT 'a; b');\n"
                + "/* ignored; */ INSERT INTO `demo` VALUES('it''s; correct'); # ignored\n");
        assertEquals(2, statements.size());
        assertTrue(statements.get(0).contains("COMMENT 'a; b'"));
        assertTrue(statements.get(1).contains("'it''s; correct'"));
    }

    @Test
    void partiallyExistingDatabaseGetsMissingTablesWithoutChangingExistingCategories() throws Exception {
        DataSource dataSource = mock(DataSource.class);
        Connection connection = mock(Connection.class);
        DatabaseMetaData metadata = mock(DatabaseMetaData.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(dataSource.getConnection()).thenReturn(connection);
        when(connection.getMetaData()).thenReturn(metadata);
        when(connection.getCatalog()).thenReturn("mental_health_test");
        Set<String> existing = Set.of("user", "knowledge_category");
        when(metadata.getTables(eq("mental_health_test"), isNull(), anyString(), any(String[].class))).thenAnswer(invocation -> {
            String table = invocation.getArgument(2);
            ResultSet result = mock(ResultSet.class);
            when(result.next()).thenReturn(existing.contains(table), false);
            when(result.getString("TABLE_NAME")).thenReturn(table);
            return result;
        });
        when(metadata.getColumns(eq("mental_health_test"), isNull(), anyString(), anyString())).thenAnswer(invocation -> {
            ResultSet result = mock(ResultSet.class);
            when(result.next()).thenReturn(true, false);
            when(result.getString("TABLE_NAME")).thenReturn(invocation.getArgument(2));
            when(result.getString("COLUMN_NAME")).thenReturn(invocation.getArgument(3));
            return result;
        });
        new SchemaInitializer(dataSource, jdbc, true).run();
        verify(jdbc).execute(startsWith("CREATE TABLE IF NOT EXISTS `user_privacy_consent`"));
        verify(jdbc, never()).execute(startsWith("CREATE TABLE IF NOT EXISTS `user`"));
        verify(jdbc, never()).execute(startsWith("CREATE TABLE IF NOT EXISTS `knowledge_category`"));
        verify(jdbc, never()).execute(startsWith("INSERT INTO `knowledge_category`"));
    }
}
