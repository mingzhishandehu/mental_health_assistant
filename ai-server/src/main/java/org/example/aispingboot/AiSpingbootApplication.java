package org.example.aispingboot;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication(exclude = org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration.class)
@EnableScheduling
public class AiSpingbootApplication {

    public static void main(String[] args) {
        configureWindowsSockets();
        SpringApplication.run(AiSpingbootApplication.class, args);
    }

    private static void configureWindowsSockets() {
        if (!System.getProperty("os.name", "").startsWith("Windows")
                || System.getProperty("jdk.net.unixdomain.tmpdir") != null) return;
        String systemRoot = System.getenv("SystemRoot");
        if (systemRoot == null) return;
        java.nio.file.Path directory = java.nio.file.Path.of(systemRoot, "Temp");
        java.nio.file.Path probe = null;
        try {
            if (!java.nio.file.Files.isDirectory(directory)) return;
            // Windows ACL checks can report false even when creating socket files works.
            probe = java.nio.file.Files.createTempFile(directory, "ai-server-socket-", ".tmp");
            System.setProperty("jdk.net.unixdomain.tmpdir", directory.toString());
        } catch (java.io.IOException | SecurityException ignored) {
            // Keep the JVM default when the short directory cannot actually be used.
        } finally {
            if (probe != null) {
                try {
                    java.nio.file.Files.deleteIfExists(probe);
                } catch (java.io.IOException | SecurityException ignored) { }
            }
        }
    }

}
