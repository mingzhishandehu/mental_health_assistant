package org.example.aispingboot.util;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.example.aispingboot.common.ResultCode;
import org.example.aispingboot.config.SecurityConfig;
import org.example.aispingboot.entity.User;
import org.example.aispingboot.service.UserService;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;
import java.util.ArrayList;

public class JwtAuthticationFilter extends OncePerRequestFilter {
    private final UserService userService;
    public JwtAuthticationFilter(UserService userService) { this.userService = userService; }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return "OPTIONS".equalsIgnoreCase(request.getMethod());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        boolean publicPath = SecurityConfig.isPublicPATH(request.getMethod(), request.getRequestURI());
        String token = JwtTokenUtil.extractTokenFromRequest(request);
        JwtTokenUtil.TokenVerificationResult claims = null;
        if (token != null && !token.isBlank()) {
            try { claims = JwtTokenUtil.validateToken(token); }
            catch (RuntimeException ignored) { /* 无效令牌在公开页面作为匿名请求。 */ }
        }
        ResultCode error = token == null ? ResultCode.ACCESS_UNAUTHORIZED : ResultCode.TOKEN_INVALID;
        if (claims != null && claims.isValid()) {
            User user = userService.findById(claims.getUserId());
            if (user != null && user.isActive()) {
                // 权限从数据库读取，管理员权限变更立即生效。
                var authorities = new ArrayList<SimpleGrantedAuthority>();
                authorities.add(new SimpleGrantedAuthority("ROLE_" + user.getUserType()));
                if (Integer.valueOf(2).equals(user.getUserType()) && Integer.valueOf(1).equals(user.getIsSuperAdmin())) {
                    authorities.add(new SimpleGrantedAuthority("ROLE_SUPER_ADMIN"));
                }
                var authentication = new UsernamePasswordAuthenticationToken(user.getId(), null, authorities);
                SecurityContextHolder.getContext().setAuthentication(authentication);
                request.setAttribute("jwtToken", token);
                chain.doFilter(request, response);
                return;
            }
            error = user == null ? ResultCode.ACCESS_UNAUTHORIZED : ResultCode.TOKEN_ACCESS_FORBIDDEN;
        }
        SecurityContextHolder.clearContext();
        if (publicPath) { chain.doFilter(request, response); return; }
        ResponseUtil.writeError(response, error);
    }
}

