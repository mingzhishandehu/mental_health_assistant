import axios from 'axios'
import { ElMessage } from 'element-plus'

// 创建axios实例
const service = axios.create({
  baseURL: '/api', // 请求的前缀
  timeout: 5000, // 请求的超时时间
})

// 请求拦截器
service.interceptors.request.use(
  (config) => {
    // 在发送请求之前做些什么
    const token = localStorage.getItem('token')
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  },
  (error) => {
    // 对请求错误做些什么
    return Promise.reject(error)
  }
)

// 响应拦截器
service.interceptors.response.use(
  (response) => {
    const { data, config, status } = response
    if (String(data?.code) === '200') {
      return data.data
    }

    const tokenErrorCodes = ['401', 'A0230', 'A0301']
    const shouldLogout = status === 401 || tokenErrorCodes.includes(String(data?.code))
    const message = data?.msg || '网络请求失败'
    if (shouldLogout && !config.url?.includes('/login')) {
      localStorage.removeItem('token')
      localStorage.removeItem('userInfo')
      ElMessage.error(message)
      window.location.href = '/auth/login'
    } else {
      ElMessage.error(message)
    }
    return Promise.reject(new Error(message))
  },
  (error) => {
    const status = error.response?.status
    const msg = error.response?.data?.msg
    if (status === 401) {
      localStorage.removeItem('token')
      localStorage.removeItem('userInfo')
      if (!window.location.pathname.includes('/auth/login')) {
        window.location.href = '/auth/login'
      }
    } else if (status === 403) {
      ElMessage.error(msg || '无权访问当前资源')
    } else if (status === 429) {
      // 触发限流（如连续登录失败）：必须给用户可见反馈
      ElMessage({ message: msg || '操作过于频繁，请稍后再试', type: 'error', grouping: true })
    } else {
      // 网络错误 / 服务不可达 / 5xx：全局兜底提示，grouping 避免轮询场景重复轰炸
      ElMessage({ message: msg || '网络异常，请稍后重试', type: 'error', grouping: true })
    }
    return Promise.reject(error)
  }
)

export default service