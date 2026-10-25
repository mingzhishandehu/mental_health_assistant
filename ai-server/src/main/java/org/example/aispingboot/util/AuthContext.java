package org.example.aispingboot.util;

import org.example.aispingboot.common.ResultCode;
import org.example.aispingboot.exception.BusinessException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

public final class AuthContext {
    private AuthContext() { }

    public static Long currentUserId() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.isAuthenticated() && authentication.getPrincipal() instanceof Long id) return id;
        throw new BusinessException(ResultCode.ACCESS_UNAUTHORIZED.getCode(), ResultCode.ACCESS_UNAUTHORIZED.getMsg());
    }

    private static boolean hasRole(String role) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        return authentication != null && authentication.isAuthenticated() && authentication.getAuthorities().stream()
                .anyMatch(authority -> role.equals(authority.getAuthority()));
    }

    public static boolean isAdmin() { return hasRole("ROLE_2"); }
    public static boolean isSuperAdmin() { return isAdmin() && hasRole("ROLE_SUPER_ADMIN"); }

    public static void requireAdmin() {
        if (!isAdmin()) throw new BusinessException(ResultCode.TOKEN_ACCESS_FORBIDDEN.getCode(), ResultCode.TOKEN_ACCESS_FORBIDDEN.getMsg());
    }

    public static void requireSuperAdmin() {
        if (!isSuperAdmin()) throw new BusinessException(ResultCode.TOKEN_ACCESS_FORBIDDEN.getCode(), "该操作需要最高管理员权限");
    }
}

