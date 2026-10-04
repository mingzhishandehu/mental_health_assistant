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

/** 修改自己的昵称（只影响展示名，不动用户名） */
export const updateNickname = (nickname) => {
    return service.put('/user/nickname', { nickname })
}

export const getKnowledgeList = (params) => {
    return service.get('/knowledge/article/page', { params })
}

export const getKnowledgeDetail = (articleId) => {
    return service.get(`/knowledge/article/${articleId}`)
}