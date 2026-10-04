import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { BusinessError, error, ResultCode } from '../utils/result.js'

/** 包装异步路由，把 reject 交给全局错误中间件 */
export function h(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next)
  }
}

/** 全局错误处理（等价 Java GlobarExceptionHandler）：业务异常返回 HTTP 200 + Result JSON */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json(error('413', '上传文件超过大小限制', null))
    return
  }
  if (err instanceof BusinessError) {
    res.json(error(err.code, err.message, err.data))
    return
  }
  console.error('[系统错误]', err)
  res.status(500).json(error(ResultCode.ERROR.code, ResultCode.ERROR.msg, null))
}
