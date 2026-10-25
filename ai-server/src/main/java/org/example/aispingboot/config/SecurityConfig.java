package org.example.aispingboot.config;

import cn.hutool.core.text.AntPathMatcher;
import org.example.aispingboot.util.JwtAuthticationFilter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.example.aispingboot.service.UserService;
import jakarta.servlet.DispatcherType;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {
    private static final AntPathMatcher antPathMatcher = new AntPathMatcher();

    @Value("${app.cors-origins:http://localhost:5173}")
    private String corsOrigins;

    public static Boolean isPublicPATH(String method, String requestUri) {
        if ("OPTIONS".equalsIgnoreCase(method)) {
            return true;
        }
        if (antPathMatcher.match("/api/user/login", requestUri)
                || antPathMatcher.match("/api/user/add", requestUri)
                || antPathMatcher.match("/api/user/reset-password", requestUri)) {
            return "POST".equalsIgnoreCase(method);
        }
        if (antPathMatcher.match("/api/test", requestUri)) {
            return "GET".equalsIgnoreCase(method);
        }
        if (antPathMatcher.match("/api/health/live", requestUri)
                || antPathMatcher.match("/api/health/ready", requestUri)) {
            return "GET".equalsIgnoreCase(method);
        }
        if (!"GET".equalsIgnoreCase(method)) {
            return false;
        }
        if (antPathMatcher.match("/uploads/knowledge/**", requestUri)) return false;
        return antPathMatcher.match("/api/user/security-question", requestUri)
                || antPathMatcher.match("/api/privacy/policy", requestUri)
                || antPathMatcher.match("/api/privacy/crisis-resources", requestUri)
                || antPathMatcher.match("/api/crisis/resources", requestUri)
                || antPathMatcher.match("/api/knowledge/category/tree", requestUri)
                || antPathMatcher.match("/api/knowledge/article/page", requestUri)
                || antPathMatcher.match("/api/knowledge/article/*", requestUri)
                || antPathMatcher.match("/uploads/**", requestUri);
    }

    @Bean
    public JwtAuthticationFilter jwtAuthticationFilter(UserService userService) {
        return new JwtAuthticationFilter(userService);
    }

    @Bean
    public FilterRegistrationBean<JwtAuthticationFilter> jwtFilterRegistration(JwtAuthticationFilter filter) {
        FilterRegistrationBean<JwtAuthticationFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(Arrays.stream(corsOrigins.split(","))
                .map(String::trim)
                .filter(origin -> !origin.isEmpty())
                .toList());
        configuration.setAllowedMethods(Arrays.asList("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        configuration.setAllowedHeaders(Arrays.asList("Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With"));
        configuration.setExposedHeaders(Arrays.asList("Content-Type"));
        configuration.setAllowCredentials(false);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http, JwtAuthticationFilter filter) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers("/uploads/knowledge/**").denyAll()
                        .requestMatchers(HttpMethod.GET, "/api/user/security-question", "/api/privacy/policy", "/api/privacy/crisis-resources", "/api/crisis/resources").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/knowledge/category/tree", "/api/knowledge/article/page", "/api/knowledge/article/*", "/uploads/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/test", "/api/health/live", "/api/health/ready").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/user/login", "/api/user/add", "/api/user/reset-password").permitAll()
                        .anyRequest().authenticated()
                )
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, error) -> org.example.aispingboot.util.ResponseUtil.writeError(response, org.example.aispingboot.common.ResultCode.ACCESS_UNAUTHORIZED))
                        .accessDeniedHandler((request, response, error) -> org.example.aispingboot.util.ResponseUtil.writeError(response, org.example.aispingboot.common.ResultCode.TOKEN_ACCESS_FORBIDDEN)))
                .addFilterBefore(filter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }
}
