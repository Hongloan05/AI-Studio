import type {RequestHandler} from 'express'
import {ApiError} from '../core.ts'

const allowedOrigins = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:3001',
  'http://localhost:3001',
])

export const localOnlyMiddleware: RequestHandler = (request, response, next) => {
  response.set('X-Content-Type-Options', 'nosniff')
  const host = request.get('host')?.toLowerCase() ?? ''
  const referrer = request.get('origin')
  if (!/^(localhost|127\.0\.0\.1)(?::(?:5173|3001))?$/.test(host)
    || (!['GET', 'HEAD'].includes(request.method) && referrer && !allowedOrigins.has(referrer))
    || (!['GET', 'HEAD'].includes(request.method) && request.get('sec-fetch-site') === 'cross-site')) {
    return next(new ApiError(403, 'LOCAL_ONLY', 'API chỉ nhận yêu cầu từ Kanji AI Studio trên máy local.'))
  }
  next()
}
