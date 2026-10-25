import service from '@/utils/request'

export const register = (data) => {
    return service.post('/user/add', data)
}

// 找回密码：获取密保问题
export const getSecurityQuestion = (username) => {
    return service.get('/user/security-question', { params: { username } })
}

// 找回密码：校验答案并重置密码
export const resetPassword = (data) => {
    return service.post('/user/reset-password', data)
}

export const startSession = (data) => {
    return service.post('/psychological-chat/session/start', data)
}

export const getSessionList = (params) => {
    return service.get('/psychological-chat/sessions', { params })
}

export const deleteSession = (sessionId) => {
    return service.delete(`/psychological-chat/sessions/${sessionId}`)
}

export const renameSession = (sessionId, sessionTitle) => {
    return service.put(`/psychological-chat/sessions/${sessionId}/title`, { sessionTitle })
}

export const getSessionDetail = (sessionId) => {
    return service.get(`/psychological-chat/sessions/${sessionId}/messages`)
}

export const getSessionEmotion = (sessionId) => {
    return service.get(`/psychological-chat/session/${sessionId}/emotion`)
}

export const addEmotionDiary = (data) => {
    return service.post('/emotion-diary', data)
}

export const getMyEmotionDiaryPage = (params) => {
    return service.get('/emotion-diary/my/page', { params })
}

/** 长期记忆：只返回当前登录用户自己的记忆 */
export const getMyMemories = () => {
    return service.get('/memory')
}

export const deleteMyMemory = (memoryId) => {
    return service.delete(`/memory/${memoryId}`)
}

/** 删除自己的情绪日记。后端会再次校验记录归属。 */
export const deleteMyEmotionDiary = (diaryId) => {
    return service.delete(`/emotion-diary/${diaryId}`)
}

/** 查看与本人数据有关的管理员访问记录（不返回敏感内容） */
export const getMyAccessLogs = () => {
    return service.get('/privacy/access-logs')
}

export const getPrivacyConsent = () => service.get('/privacy/consent')
export const savePrivacyConsent = (accepted, policyVersion) =>
    service.post('/privacy/consent', { accepted, policyVersion })
export const getPrivacyPolicy = () => service.get('/privacy/policy')
export const getCrisisResources = () => service.get('/privacy/crisis-resources')
export const deleteAccount = () => service.delete('/privacy/account')

/** 修改自己的昵称（只影响展示名，不动用户名） */
export const updateNickname = async (nickname) => {
    const result = await service.put('/user/nickname', { nickname })
    let currentUser = {}
    try {
        currentUser = JSON.parse(localStorage.getItem('userInfo') || '{}') || {}
    } catch {
        currentUser = {}
    }
    localStorage.setItem('userInfo', JSON.stringify({
        ...currentUser,
        nickname: result?.nickname ?? nickname.trim(),
    }))
    return result
}

export const getKnowledgeList = (params) => {
    return service.get('/knowledge/article/page', { params })
}

export const getKnowledgeDetail = (articleId) => {
    return service.get(`/knowledge/article/${articleId}`)
}
