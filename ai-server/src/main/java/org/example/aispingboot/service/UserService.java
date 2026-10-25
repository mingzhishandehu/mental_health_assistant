package org.example.aispingboot.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import org.example.aispingboot.DTO.command.UserLoginCommandDTO;
import org.example.aispingboot.DTO.command.UserRegisterCommandDTO;
import org.example.aispingboot.DTO.response.UserLoginResponseDTO;
import org.example.aispingboot.entity.User;
import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.mapper.UserMapper;
import org.example.aispingboot.service.convert.UserConvert;
import org.example.aispingboot.util.JwtTokenUtil;
import org.example.aispingboot.util.PasswordHashing;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import java.time.LocalDateTime;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class UserService {
    private final UserMapper userMapper;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();
    private final Map<Long, ResetFailures> resetFailures = new ConcurrentHashMap<>();
    private final Object[] resetLocks = java.util.stream.IntStream.range(0, 256).mapToObj(ignored -> new Object()).toArray();

    public UserService(UserMapper userMapper) { this.userMapper = userMapper; }

    public UserLoginResponseDTO login(UserLoginCommandDTO command) {
        if (command.getUsername() == null || command.getUsername().isBlank()
                || command.getPassword() == null || command.getPassword().isBlank()) {
            throw new BusinessException("400", "用户名或密码不能为空");
        }
        User user = findByName(command.getUsername());
        if (user == null || !user.isActive() || !passwordEncoder.matches(command.getPassword().trim(), user.getPassword())) {
            throw new BusinessException("用户名或密码错误");
        }
        String token = JwtTokenUtil.generateToken(user.getId(), user.getUsername(), user.getUserType());
        return UserConvert.entityToLoginResponse(token, UserConvert.entityToDetailResponse(user));
    }

    public UserLoginResponseDTO.UserDetailResponseDTO register(UserRegisterCommandDTO command) {
        if (command.getUsername() == null || command.getUsername().isBlank() || command.getEmail() == null
                || command.getEmail().isBlank() || command.getPassword() == null || command.getPassword().isBlank()) {
            throw new BusinessException("400", "用户名、邮箱和密码不能为空");
        }
        if (command.getUsername().length() > 50) throw new BusinessException("400", "用户名长度不能超过50位");
        if (command.getEmail().length() > 100) throw new BusinessException("400", "邮箱长度不能超过100位");
        if (command.getPassword().length() > 64) throw new BusinessException("400", "密码长度不能超过64位");
        if (command.getPassword().length() < 8) throw new BusinessException("400", "密码长度不能少于8位");
        if (!command.getPassword().equals(command.getConfirmPassword())) throw new BusinessException("两次输入密码不一致");
        if (command.getSecurityQuestion() == null || command.getSecurityQuestion().isBlank()
                || command.getSecurityAnswer() == null || command.getSecurityAnswer().isBlank()) {
            throw new BusinessException("400", "请设置密保问题和答案（用于找回密码）");
        }
        if (command.getSecurityQuestion().trim().length() > 200) throw new BusinessException("400", "密保问题不能超过200字");
        if (command.getSecurityAnswer().trim().length() > 100) throw new BusinessException("400", "密保答案不能超过100字");
        if (command.getNickname() != null && command.getNickname().length() > 50) throw new BusinessException("400", "昵称长度不能超过50个字符");
        if (command.getPhone() != null && command.getPhone().length() > 20) throw new BusinessException("400", "手机号长度不能超过20个字符");
        if (userMapper.selectCount(new LambdaQueryWrapper<User>().eq(User::getUsername, command.getUsername())) > 0) {
            throw new BusinessException("用户名已存在");
        }
        if (userMapper.selectCount(new LambdaQueryWrapper<User>().eq(User::getEmail, command.getEmail())) > 0) {
            throw new BusinessException("邮箱已存在");
        }
        command.setUserType(1);
        User user = UserConvert.registerCommandToEntity(command, PasswordHashing.encode(command.getPassword().trim()));
        user.setSecurityQuestion(command.getSecurityQuestion().trim());
        user.setSecurityAnswer(PasswordHashing.encode(command.getSecurityAnswer().trim().toLowerCase(Locale.ROOT)));
        user.setIsSuperAdmin(0);
        try { userMapper.insert(user); }
        catch (DuplicateKeyException exception) { throw new BusinessException("用户名或邮箱已存在"); }
        User saved = userMapper.selectById(user.getId());
        return UserConvert.entityToDetailResponse(saved == null ? user : saved);
    }

    public User findById(Long id) { return userMapper.selectById(id); }

    public UserLoginResponseDTO.UserDetailResponseDTO getUserById(Long userId) {
        User user = findById(userId);
        if (user == null) throw new BusinessException("401", "用户不存在");
        return UserConvert.entityToDetailResponse(user);
    }

    public Map<String, String> getSecurityQuestion(String name) {
        User user = recoverableUser(name);
        return Map.of("username", user.getUsername(), "securityQuestion", user.getSecurityQuestion());
    }

    public Map<String, String> resetPassword(Map<String, String> command) {
        String answer = java.util.Objects.toString(command.get("securityAnswer"), "").trim();
        String password = java.util.Objects.toString(command.get("newPassword"), "");
        if (answer.isEmpty() || answer.length() > 100 || password.isBlank() || password.length() < 8 || password.length() > 64) {
            throw new BusinessException("400", "密保答案不能为空且不超过100字，新密码长度须为8到64位");
        }
        if (!password.equals(command.get("confirmPassword"))) throw new BusinessException("两次输入密码不一致");
        User user = recoverableUser(command.get("username"));
        synchronized (resetLocks[Math.floorMod(user.getId().hashCode(), resetLocks.length)]) {
            ResetFailures failures = resetFailures.computeIfAbsent(user.getId(), ignored -> new ResetFailures());
            long now = System.currentTimeMillis();
            if (failures.lockUntil > now) throw new BusinessException("密保答案错误次数过多，请 " + ((failures.lockUntil - now + 59_999) / 60_000) + " 分钟后再试");
            if (failures.lockUntil != 0) { failures.count = 0; failures.lockUntil = 0; }
            if (user.getSecurityAnswer() == null || !passwordEncoder.matches(answer.toLowerCase(Locale.ROOT), user.getSecurityAnswer())) {
                if (++failures.count >= 5) failures.lockUntil = now + 15 * 60_000;
                throw new BusinessException("密保答案不正确");
            }
            user.setPassword(PasswordHashing.encode(password.trim()));
            user.setUpdatedAt(LocalDateTime.now());
            userMapper.updateById(user);
            resetFailures.remove(user.getId());
        }
        return Map.of("username", user.getUsername());
    }

    public Map<String, String> updateNickname(long userId, String nickname) {
        String clean = nickname == null ? "" : nickname.trim();
        if (clean.isEmpty()) throw new BusinessException("昵称不能为空");
        if (clean.length() > 20) throw new BusinessException("昵称最多 20 个字");
        User user = User.builder().id(userId).nickname(clean).updatedAt(LocalDateTime.now()).build();
        userMapper.updateById(user);
        return Map.of("nickname", clean);
    }

    private User findByName(String name) {
        if (name == null || name.isBlank() || name.length() > 100) throw new BusinessException("400", "请输入用户名或邮箱");
        return userMapper.selectOne(new LambdaQueryWrapper<User>()
                .eq(User::getUsername, name.trim()).or().eq(User::getEmail, name.trim()).last("LIMIT 1"));
    }

    private User recoverableUser(String name) {
        if (name == null || name.isBlank() || name.length() > 100) throw new BusinessException("400", "请输入用户名或邮箱");
        String canonical = name.trim().toLowerCase(Locale.ROOT);
        User user = userMapper.selectOne(new LambdaQueryWrapper<User>()
                .apply("(LOWER(username) = {0} OR LOWER(email) = {0})", canonical).last("LIMIT 1"));
        if (user == null || !user.isActive() || user.getSecurityQuestion() == null || user.getSecurityQuestion().isBlank()
                || user.getSecurityAnswer() == null || user.getSecurityAnswer().isBlank()) {
            throw new BusinessException("账户信息不可用于自助找回密码");
        }
        return user;
    }

    private static final class ResetFailures { int count; long lockUntil; }
}

