import type {ErrorRequestHandler, RequestHandler} from 'express'
import {z} from 'zod'
import {ApiError} from '../core.ts'

export const apiNotFoundHandler: RequestHandler = (_request, _response, next) => {
  next(new ApiError(404, 'API_NOT_FOUND', 'Không tìm thấy endpoint.'))
}

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error)
  if (error instanceof z.ZodError) {
    if (error.issues.some((issue) => issue.path.at(-1) === 'apiKey')) {
      response.status(400).json({
        error: {
          code: 'INVALID_KEY_FORMAT',
          message: 'Định dạng key chưa đúng. Mở API Keys trong Google AI Studio, chọn Copy API key rồi dán vào ô Gemini API Key.',
        },
      })
      return
    }
    response.status(400).json({
      error: {
        code: 'INVALID_INPUT',
        message: 'Dữ liệu không hợp lệ: ' + error.issues.map((issue) => issue.path.join('.') || 'body').join(', '),
      },
    })
    return
  }
  if (error instanceof ApiError) {
    response.status(error.status).json({error: {code: error.code, message: error.message}})
    return
  }
  const status = [400, 404, 413].includes(error?.status) ? error.status as number : 500
  response.status(status).json({
    error: {
      code: 'REQUEST_FAILED',
      message: 'Không thể xử lý yêu cầu. Kiểm tra định dạng dữ liệu và các tệp local.',
    },
  })
}
