package org.example.aispingboot.util;

import org.springframework.security.crypto.bcrypt.BCrypt;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public final class PasswordHashing {
    private PasswordHashing() {}

    /** 保持现有 bcrypt 凭据按 UTF-8 前 72 字节参与计算的行为。 */
    public static String encode(String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        return BCrypt.hashpw(bytes.length > 72 ? Arrays.copyOf(bytes, 72) : bytes, BCrypt.gensalt(10));
    }
}
