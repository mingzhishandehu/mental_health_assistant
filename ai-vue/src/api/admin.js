import service from '@/utils/request'

export function login(data) {
    return service.post('/user/login', data)
}


export function categoryTree() {
    return service.get('/knowledge/category/tree')
}

export function articlePage(params) {
     return service.get('/knowledge/article/page', { params })
}

export function uploadFile(file, businessInfo) {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('businessType', 'ARTICLE')
    formData.append('businessId', businessInfo.businessId)
    formData.append('businessField', 'cover')

    // 覆盖全局 5s 超时：上传走慢网络时 5s 必被掐断
    return service.post('/file/upload', formData, { timeout: 60000 })
}


export function createArticle(data) {
    return service.post('/knowledge/article', data)
}

/* ---------------- 高危预警 ----------------
   两类管理员都能访问：平时普通管理员看不到用户对话，
   有人出现危机时才通过预警看到触发那一段。 */

export function getCrisisAlerts(limit = 50, status) {
    return service.get('/crisis/alerts', {
        params: { limit, ...(status ? { status } : {}) },
    })
}

/** 轮询兜底用：只取待处理数量，比拉整个列表便宜 */
export function getCrisisPendingCount() {
    return service.get('/crisis/alerts/pending-count')
}

/** 读取该预警对应会话的完整对话 —— 两类管理员都能看 */
export function getCrisisAlertMessages(alertId) {
    return service.get(`/crisis/alerts/${alertId}/messages`)
}

/**
 * 标记已处理。
 * @param {object} payload { note: 处理备注, referral: 转介记录 }
 */
export function handleCrisisAlert(alertId, payload = {}) {
    return service.put(`/crisis/alerts/${alertId}/handle`, payload)
}

/** 撤回处理，把预警退回待处理 */
export function unhandleCrisisAlert(alertId) {
    return service.put(`/crisis/alerts/${alertId}/unhandle`)
}

/**
 * 取完整联系方式。
 * ⚠️ 这个调用会**留下审计流水**（谁、何时、看了谁），不要拿它去做轮询或预加载。
 */
export function getCrisisContact(alertId) {
    return service.get(`/crisis/alerts/${alertId}/contact`)
}

/** 联系方式查看流水（只有超管能调） */
export function getContactViewLogs(limit = 100) {
    return service.get('/crisis/contact-views', { params: { limit } })
}

export function getArticleDetail(id) {
    // preview=1 告诉后端"这是后台预览，别算阅读量"
    // —— 否则编辑文章时每打开一次就 +1，真实数据会被自己的预览污染
    return service.get(`/knowledge/article/${id}`, { params: { preview: 1 } })
}


export function updateArticle(id, data) {
    return service.put(`/knowledge/article/${id}`, data)
}

export function changeArticleStatus(id, data) {
    return service.put(`/knowledge/article/${id}/status`, data)
}

export function deleteArticle(id) {
    return service.delete(`/knowledge/article/${id}`)
}

export function getConsultationPage(params) {
    return service.get('/psychological-chat/sessions', { params })
}

export function getSessionDetail(sessionId) {
    return service.get(`/psychological-chat/sessions/${sessionId}/messages`)
}

export function getEmotionalPage(params) {
    return service.get('/emotion-diary/admin/page', { params })
}

export function deleteEmotional(id) {
    return service.delete(`/emotion-diary/admin/${id}`)
}

export function getAnalyticsOverview() {
    return service.get(`/data-analytics/overview`)
}

/* ---------- 文档知识库（仅管理员） ---------- */

export function uploadKnowledgeDocument(file) {
    const formData = new FormData()
    formData.append('file', file)
    // 文档可达 20MB，用更长的超时
    return service.post('/knowledge-document/upload', formData, { timeout: 120000 })
}

export function knowledgeDocumentList() {
    return service.get('/knowledge-document/list')
}

export function reindexKnowledgeDocument(id) {
    return service.post(`/knowledge-document/${id}/reindex`)
}

export function deleteKnowledgeDocument(id) {
    return service.delete(`/knowledge-document/${id}`)
}

export function logout() {
    return service.post('/user/logout')
}