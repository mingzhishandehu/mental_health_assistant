package org.example.aispingboot.service;

import jakarta.validation.Validation;
import org.example.aispingboot.DTO.command.UserLoginCommandDTO;
import org.example.aispingboot.DTO.command.UserRegisterCommandDTO;
import org.example.aispingboot.entity.User;
import org.example.aispingboot.exception.BusinessException;
import org.example.aispingboot.mapper.UserMapper;
import org.example.aispingboot.util.PasswordHashing;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class UserBoundaryTest {
    @Test
    void registrationAcceptsChineseNamesAndOptionalInternationalPhoneNumbers() {
        UserRegisterCommandDTO command = new UserRegisterCommandDTO();
        command.setUsername("张小明");
        command.setEmail("test@example.test");
        command.setPhone("+852 2345 6789");
        command.setPassword("password-123");
        command.setConfirmPassword("password-123");
        command.setSecurityQuestion("测试问题");
        command.setSecurityAnswer("测试答案");
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            assertTrue(factory.getValidator().validate(command).isEmpty());
            command.setPhone("");
            assertTrue(factory.getValidator().validate(command).isEmpty());
        }
    }

    @Test
    void loginStillAcceptsExistingOneCharacterUsernames() {
        UserLoginCommandDTO command = new UserLoginCommandDTO();
        command.setUsername("张");
        command.setPassword("password-123");
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            assertTrue(factory.getValidator().validate(command).isEmpty());
        }
    }

    @Test
    void blankReplacementPasswordCannotLockAUserOut() {
        UserMapper users = mock(UserMapper.class);
        assertThrows(BusinessException.class, () -> new UserService(users).resetPassword(Map.of(
                "username", "legacy", "securityAnswer", "answer",
                "newPassword", "        ", "confirmPassword", "        ")));
        verifyNoInteractions(users);
    }

    @Test
    void registrationSupportsLongUnicodePasswordsAndSecurityAnswers() {
        UserMapper users = mock(UserMapper.class);
        UserRegisterCommandDTO command = new UserRegisterCommandDTO();
        String password = "a" + "密".repeat(25);
        String answer = "密保答案".repeat(20);
        command.setUsername("张小明");
        command.setEmail("test@example.test");
        command.setPassword(password);
        command.setConfirmPassword(password);
        command.setSecurityQuestion("测试问题");
        command.setSecurityAnswer(answer);
        new UserService(users).register(command);
        ArgumentCaptor<User> inserted = ArgumentCaptor.forClass(User.class);
        verify(users).insert(inserted.capture());
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
        assertTrue(encoder.matches(password, inserted.getValue().getPassword()));
        assertTrue(encoder.matches(answer, inserted.getValue().getSecurityAnswer()));
    }

    @Test
    void passwordRecoverySupportsLongUnicodeCredentials() {
        UserMapper users = mock(UserMapper.class);
        String answer = "密保答案".repeat(20);
        User user = User.builder().id(42L).username("legacy").userType(1).status(1)
                .securityQuestion("测试问题").securityAnswer(PasswordHashing.encode(answer)).build();
        when(users.selectOne(any())).thenReturn(user);
        String password = "a" + "密".repeat(25);
        new UserService(users).resetPassword(Map.of("username", "legacy", "securityAnswer", answer,
                "newPassword", password, "confirmPassword", password));
        verify(users).updateById(user);
        assertTrue(new BCryptPasswordEncoder().matches(password, user.getPassword()));
    }

    @Test
    void fiveIncorrectAnswersLockTheAccountEvenWhenTheNextAnswerIsCorrect() {
        UserMapper users = mock(UserMapper.class);
        User user = User.builder().id(42L).username("legacy").userType(1).status(1)
                .securityQuestion("测试问题")
                .securityAnswer(new BCryptPasswordEncoder().encode("answer")).build();
        when(users.selectOne(any())).thenReturn(user);
        UserService service = new UserService(users);
        Map<String, String> wrong = Map.of("username", "legacy", "securityAnswer", "wrong",
                "newPassword", "new-password-123", "confirmPassword", "new-password-123");
        for (int index = 0; index < 5; index++) {
            assertThrows(BusinessException.class, () -> service.resetPassword(wrong));
        }
        BusinessException locked = assertThrows(BusinessException.class, () -> service.resetPassword(Map.of(
                "username", "legacy", "securityAnswer", "answer",
                "newPassword", "new-password-123", "confirmPassword", "new-password-123")));
        assertTrue(locked.getMessage().contains("15 分钟"));
        verify(users, never()).updateById(any(User.class));
    }
}
