package org.example.aispingboot.service;

import cn.hutool.core.date.DateUnit;
import cn.hutool.core.date.DateUtil;
import cn.hutool.core.util.StrUtil;
import org.example.aispingboot.DTO.command.ConsultationSessionCreateDTO;
import org.example.aispingboot.entity.ConsultationSession;
import org.example.aispingboot.entity.User;
import org.example.aispingboot.mapper.ConsultationSessionMapper;
import org.example.aispingboot.mapper.UserMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.example.aispingboot.exception.BusinessException;

import java.time.LocalDateTime;

@Service
public class ConsultationSessionService {
    @Autowired
    private UserMapper userMapper;

    @Autowired
    private ConsultationSessionMapper consultationSessionMapper;
    @Autowired private JdbcTemplate jdbc;

    @Transactional
    public ConsultationSession createSession(Long userId, ConsultationSessionCreateDTO createDTO) {
        String initial = createDTO.getInitialMessage() == null ? "" : createDTO.getInitialMessage().trim();
        String title = createDTO.getSessionTitle() == null ? "" : createDTO.getSessionTitle().trim();
        if (initial.isBlank()) throw new BusinessException("400", "初始消息不能为空");
        if (initial.length() > 2000) throw new BusinessException("400", "消息不能超过2000字");
        if (title.length() > 200) throw new BusinessException("400", "会话标题不能超过200字");
        createDTO.setInitialMessage(initial);
        createDTO.setSessionTitle(title);
        if (jdbc.queryForList("SELECT id FROM `user` WHERE id=? AND status=1 FOR UPDATE", userId).isEmpty())
            throw new BusinessException("401", "用户不存在或已注销");
        User user =userMapper.selectById(userId);
        if (user != null) {
            // 创建会话记录
             ConsultationSession session = ConsultationSession.builder()
                    .userId(userId)
                    .sessionTitle(createDTO.getSessionTitle())
                    .startedAt(LocalDateTime.now())
                    .build();
            // 如果未提供标题
            if (StrUtil.isBlank(createDTO.getSessionTitle())) {
                session.setSessionTitle("宁渡AI助手 - " + DateUtil.format(LocalDateTime.now(), "MM-dd HH:mm"));
            }

            // 插入记录
            consultationSessionMapper.insert(session);
            return session;
        }

        throw new BusinessException("401", "用户不存在或已注销");
    }
}
