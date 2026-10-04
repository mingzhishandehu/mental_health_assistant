/**
 * 统一响应包装与错误码 —— 与 Java 版 Result / ResultCode 完全一致。
 * 前端 axios 拦截器按 String(code) === '200' 判断成功。
 */
export const ResultCode = {
  SUCCESS: { code: '200', msg: '操作成功' },
  ERROR: { code: '-1', msg: '操作失败' },
  UNAUTHORIZED: { code: '401', msg: '暂未登录或token已经过期' },
  PARAM_ERROR: { code: '400', msg: '参数错误' },
  BUSINESS_ERROR: { code: '6000', msg: '业务处理失败' },
  TOKEN_INVALID: { code: 'A0230', msg: 'token无效' },
  TOKEN_ACCESS_FORBIDDEN: { code: 'A0231', msg: 'token已被禁止访问' },
  ACCESS_UNAUTHORIZED: { code: 'A0301', msg: '访问未授权' },
} as const

export interface ApiResult<T = unknown> {
  code: string
  msg: string
  data: T | null
}

export function ok<T>(data?: T): ApiResult<T> {
  return {
    code: ResultCode.SUCCESS.code,
    msg: ResultCode.SUCCESS.msg,
    data: data ?? null
  }
}

export function error(code: string, msg: string, data: unknown = null): ApiResult {
  return {
    code,
    msg,
    data
  }
}

/** 业务异常（等价 Java BusinessException），由全局错误中间件转成 Result JSON */
export class BusinessError extends Error {
  code: string
  data: unknown

  constructor(
    message: string,
    code: string = ResultCode.BUSINESS_ERROR.code,
    data: unknown = null) {

    super(message)
    this.code = code
    this.data = data
  }
}
