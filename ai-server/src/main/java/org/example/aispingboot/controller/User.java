package org.example.aispingboot.controller;

import com.auth0.jwt.interfaces.DecodedJWT;
import jakarta.annotation.Resource;
import jakarta.validation.Valid;
import org.example.aispingboot.DTO.command.UserLoginCommandDTO;
import org.example.aispingboot.DTO.command.UserRegisterCommandDTO;
import org.example.aispingboot.DTO.response.UserLoginResponseDTO;
import org.example.aispingboot.common.Result;
import org.example.aispingboot.service.UserService;
import org.example.aispingboot.service.AttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;
import org.example.aispingboot.util.JwtTokenUtil;
import org.example.aispingboot.util.AuthContext;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequestMapping("/api/user")
public class User {
    @Resource
    private UserService userService;
    @Resource
    private AttemptLimiter attemptLimiter;

    // 用户登录接口
    @PostMapping("/login")
    public Result<UserLoginResponseDTO> login(@RequestBody UserLoginCommandDTO commandDTO, HttpServletRequest request) {
        attemptLimiter.take("login-ip", request.getRemoteAddr(), 20, 600000);
        // 调用服务层登录方法
        UserLoginResponseDTO result = userService.login(commandDTO);
        return Result.ok(result);
    }

    // 用户注册接口
    @PostMapping("/add")
    public Result<UserLoginResponseDTO.UserDetailResponseDTO> register(@RequestBody UserRegisterCommandDTO commandDTO, HttpServletRequest request) {
        attemptLimiter.take("register-ip", request.getRemoteAddr(), 10, 600000);
        UserLoginResponseDTO.UserDetailResponseDTO result = userService.register(commandDTO);
        return Result.ok(result);
    }

    // 获取当前用户
    @PostMapping("/logout")
    public Result<Void> logout() {
        return Result.ok();
    }

    @GetMapping("/current")
    public Result<UserLoginResponseDTO.UserDetailResponseDTO> getCurrentUser() {
        // 如何从token中解析出用户的id
        String token = JwtTokenUtil.getCurrentToken();
        DecodedJWT jwt = JwtTokenUtil.verifyToken(token);
        Long userId = jwt.getClaim("userId").asLong();
        // 调用service层获取用户详情
        UserLoginResponseDTO.UserDetailResponseDTO result = userService.getUserById(userId);
        return Result.ok(result);
    }

    @GetMapping("/security-question")
    public Result<Map<String, String>> securityQuestion(@RequestParam(defaultValue = "") String username, HttpServletRequest request) {
        attemptLimiter.take("question-ip", request.getRemoteAddr(), 30, 60000);
        attemptLimiter.take("question-account", username, 10, 600000);
        return Result.ok(userService.getSecurityQuestion(username));
    }

    @PostMapping("/reset-password")
    public Result<Map<String, String>> resetPassword(@RequestBody Map<String, String> command, HttpServletRequest request) {
        attemptLimiter.take("reset-ip", request.getRemoteAddr(), 10, 600000);
        attemptLimiter.take("reset-account", command.get("username"), 5, 900000);
        return Result.ok(userService.resetPassword(command));
    }

    @PutMapping("/nickname")
    public Result<Map<String, String>> nickname(@RequestBody Map<String, String> command) {
        return Result.ok(userService.updateNickname(AuthContext.currentUserId(), command.get("nickname")));
    }

}
