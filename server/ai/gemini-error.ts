import {ApiError} from '../core.ts'

const safeReasons = new Set([
  'INVALID_ARGUMENT', 'INVALID_REQUEST', 'PARAMETER_UNKNOWN', 'OUT_OF_RANGE', 'FAILED_PRECONDITION',
  'UNAUTHENTICATED', 'AUTHENTICATION', 'PERMISSION_DENIED', 'PAYMENT_REQUIRED', 'NOT_FOUND',
  'MODEL_NOT_FOUND', 'ALREADY_EXISTS', 'ABORTED', 'CANCELLED', 'RESOURCE_EXHAUSTED', 'RATE_LIMIT_EXCEEDED',
  'QUOTA_EXCEEDED', 'TOO_MANY_REQUESTS', 'INTERNAL', 'INTERNAL_SERVER_ERROR', 'API_ERROR', 'UNIMPLEMENTED',
  'UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'DEADLINE_EXCEEDED',
])

const networkCodes = new Set([
  'APICONNECTIONERROR', 'APICONNECTIONTIMEOUTERROR', 'TIMEOUTERROR', 'ETIMEDOUT', 'ESOCKETTIMEDOUT',
  'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
])

const maxMessageLength = 24_000

function httpStatus(value: unknown) {
  const status = typeof value === 'string' && /^[45]\d\d$/.test(value) ? Number(value) : value
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined
}

function jsonEnvelope(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown
  } catch {
    return undefined
  }
}

function inspectError(error: unknown, key: string) {
  let status: number | undefined
  let nodesRemaining = 60
  const codes = new Set<string>()
  const messages = new Set<string>()
  const visited = new WeakSet<object>()

  function addCode(raw: unknown) {
    if (typeof raw === 'string' && /^[A-Za-z][A-Za-z0-9_]{1,65}$/.test(raw) && raw !== key) codes.add(raw.toUpperCase())
  }

  function visit(value: unknown, depth: number) {
    if (depth > 7 || nodesRemaining-- <= 0) return
    if (typeof value === 'string') {
      const text = value.slice(0, maxMessageLength).trim()
      status ??= httpStatus(text.match(/^(?:HTTP\s+)?([45]\d\d)\b/i)?.[1])
      addCode(text)
      const parsed = jsonEnvelope(text)
      if (parsed !== undefined) visit(parsed, depth + 1)
      else messages.add(key ? text.replaceAll(key, '[ẩn]') : text)
      return
    }
    if (!value || typeof value !== 'object' || visited.has(value)) return
    visited.add(value)
    const record = value as Record<string, unknown>
    status ??= httpStatus(record.status) ?? httpStatus(record.statusCode) ?? httpStatus(record.code)
    for (const field of ['code', 'status', 'reason', 'type', 'name']) addCode(record[field])
    if (Array.isArray(record.details)) {
      for (const detail of record.details.slice(0, 15)) {
        if (detail && typeof detail === 'object') addCode((detail as Record<string, unknown>).reason)
      }
    }
    for (const field of ['error', 'body', 'data', 'response', 'message', 'cause']) {
      if (record[field] !== undefined) visit(record[field], depth + 1)
    }
  }

  visit(error, 0)
  const reason = [...codes].find(code => safeReasons.has(code) && (!key || !code.includes(key)))
  const metadata = [status && `HTTP ${status}`, reason].filter(Boolean).join(' / ')
  return {
    status,
    codes,
    facts: metadata ? ` (${metadata})` : '',
    has: (...values: string[]) => values.some(value => codes.has(value)),
    mentions: (pattern: RegExp) => [...messages].some(message => pattern.test(message)),
  }
}

export function geminiError(error: unknown, key: string): ApiError {
  const {status, codes, facts, has, mentions} = inspectError(error, key)

  if (has('API_KEY_LEAKED', 'API_KEY_BLOCKED', 'API_KEY_COMPROMISED')
    || mentions(/api key.{0,50}(?:reported as leaked|found to be compromised)/i)) {
    return new ApiError(401, 'INVALID_API_KEY', 'Gemini đã chặn khóa này. Tạo khóa mới trong Google AI Studio rồi lưu lại ở Settings.')
  }
  if (has('API_KEY_INVALID', 'API_KEY_EXPIRED', 'API_KEY_REVOKED')
    || mentions(/\b(?:invalid api key|api key (?:is )?(?:not valid|invalid|expired|revoked))\b/i)) {
    return new ApiError(401, 'INVALID_API_KEY', 'Invalid API Key. Kiểm tra khóa trong Google AI Studio rồi nhập lại ở Settings.')
  }
  if (has('API_KEY_UNRESTRICTED', 'UNRESTRICTED_API_KEY') || mentions(/\bunrestricted (?:standard )?api keys?\b/i)) {
    return new ApiError(403, 'GEMINI_KEY_RESTRICTED', 'Gemini yêu cầu giới hạn quyền của khóa. Trong Google AI Studio, giới hạn khóa cho Gemini API hoặc tạo khóa mới rồi lưu lại.')
  }
  if (has('API_KEY_SERVICE_BLOCKED', 'API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_HTTP_REFERRER_BLOCKED',
    'API_KEY_ANDROID_APP_BLOCKED', 'API_KEY_IOS_APP_BLOCKED', 'SERVICE_DISABLED', 'ACCESS_NOT_CONFIGURED')
    || mentions(/(?:requests? (?:from|to).{0,100} (?:are|is) blocked|generative language api.{0,50}(?:disabled|has not been used))/i)) {
    return new ApiError(403, 'GEMINI_KEY_RESTRICTED', 'Gemini API bị giới hạn theo khóa hoặc dịch vụ của dự án. Kiểm tra mục API restrictions, quyền của nguồn gọi và trạng thái Generative Language API trong Google Cloud.')
  }
  if (mentions(/api key.{0,35}(?:was blocked|has been blocked|is blocked)/i)) {
    return new ApiError(401, 'INVALID_API_KEY', 'Gemini đã chặn khóa này. Tạo khóa mới trong Google AI Studio rồi lưu lại ở Settings.')
  }
  if (has('FREE_TIER_UNAVAILABLE', 'FREE_TIER_NOT_AVAILABLE')
    || mentions(/\bfree[- ]tier.{0,70}(?:not available|unavailable|not supported|disabled|ineligible)/i)) {
    return new ApiError(403, 'GEMINI_FREE_TIER_UNAVAILABLE', 'Free tier của Gemini không khả dụng cho dự án hoặc khu vực hiện tại. Kiểm tra trạng thái dự án, điều kiện tài khoản và gói sử dụng trong Google AI Studio.')
  }
  if (has('LOCATION_NOT_SUPPORTED', 'REGION_NOT_SUPPORTED', 'COUNTRY_NOT_SUPPORTED')
    || mentions(/\b(?:location|region|country).{0,30}(?:not supported|not available|unsupported)|\bnot available in your (?:location|region|country)/i)) {
    return new ApiError(403, 'GEMINI_REGION_UNAVAILABLE', 'Gemini báo khu vực hiện tại chưa được hỗ trợ cho yêu cầu này. Kiểm tra danh sách khu vực được hỗ trợ và gói của dự án trong Google AI Studio.')
  }
  const billingRequired = status === 402 || has('PAYMENT_REQUIRED', 'BILLING_DISABLED', 'BILLING_NOT_ACTIVE', 'BILLING_NOT_ENABLED',
    'BILLING_REQUIRED', 'BILLING_ACCOUNT_INVALID', 'INSUFFICIENT_CREDITS', 'PROJECT_BILLING_INFO_NOT_FOUND')
  if (!billingRequired && (has('PROJECT_ACCESS_DENIED', 'PROJECT_RESTRICTED', 'CONSUMER_SUSPENDED', 'ORG_RESTRICTION_VIOLATION')
    || mentions(/\bproject.{0,50}(?:denied access|restricted|suspended|blocked)|access (?:was |has been )?denied (?:for|to) (?:this|your) project/i))) {
    return new ApiError(403, 'GEMINI_PROJECT_RESTRICTED', 'Dự án bị giới hạn quyền truy cập Gemini. Mở Projects trong Google AI Studio để kiểm tra trạng thái dự án và hoàn tất bước xác minh tài khoản nếu được yêu cầu.')
  }
  if (billingRequired || mentions(/\bbilling.{0,55}(?:disabled|not enabled|not active|not configured|required|must be enabled)|(?:enable|set up) billing|\b(?:prepay|credit)\b.{0,40}(?:depleted|insufficient|exhausted)/i)) {
    return new ApiError(402, 'GEMINI_BILLING_REQUIRED', 'Gemini yêu cầu cấu hình thanh toán hoặc bổ sung tín dụng. Kiểm tra mục Billing của dự án trong Google AI Studio trước khi thử lại.')
  }
  if (status === 429 || has('RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED', 'RATE_LIMIT_EXCEEDED', 'TOO_MANY_REQUESTS', 'USER_RATE_LIMIT_EXCEEDED')
    || mentions(/\b(?:quota exceeded|rate limit exceeded|too many requests)\b/i)) {
    return new ApiError(429, 'QUOTA_EXCEEDED', 'Quota exceeded. Kiểm tra giới hạn của model trong Google AI Studio và thử lại sau khi hạn mức được đặt lại.')
  }
  if (status === 401 || has('UNAUTHENTICATED', 'AUTHENTICATION')) {
    return new ApiError(401, 'INVALID_API_KEY', 'Invalid API Key. Kiểm tra khóa trong Google AI Studio rồi nhập lại ở Settings.')
  }
  const unavailable = status !== undefined && status >= 500
    || has('SERVICE_UNAVAILABLE', 'UNAVAILABLE', 'API_ERROR', 'INTERNAL', 'INTERNAL_SERVER_ERROR', 'DEADLINE_EXCEEDED')
  if (status === 501 || has('MODEL_NOT_FOUND', 'MODEL_NOT_SUPPORTED', 'MODEL_UNAVAILABLE', 'UNIMPLEMENTED')
    || (!unavailable && (status === 404 && !has('NOT_FOUND')
      || mentions(/\b(?:models?\b.{0,130}(?:not found|not supported|not available|unavailable|doesn.t support|does not support|does not exist|is retired|only (?:supported|available) (?:in|through|via))|unsupported model)\b/i)))) {
    return new ApiError(400, 'MODEL_UNAVAILABLE', 'Model unavailable. Tải lại danh sách trong Settings và chọn model hỗ trợ tác vụ Text hoặc TTS đang dùng.')
  }
  if (unavailable) {
    return new ApiError(503, 'NETWORK_ERROR', `Gemini tạm thời không phản hồi${facts}. Thử lại sau ít phút.`)
  }
  if (status === 403 || has('PERMISSION_DENIED', 'FORBIDDEN', 'ACCESS_DENIED')) {
    return new ApiError(403, 'GEMINI_ACCESS_DENIED', `Gemini từ chối quyền truy cập${facts}. Kiểm tra quyền của khóa, quyền dùng model và trạng thái dự án trong Google AI Studio.`)
  }
  if (status === 408 || [...codes].some(code => networkCodes.has(code)) || mentions(/\b(?:fetch failed|network error|connection error|socket hang up|timed out)\b/i)) {
    return new ApiError(503, 'NETWORK_ERROR', 'Network error. Kiểm tra kết nối Internet hoặc proxy, rồi thử kết nối Gemini lại.')
  }
  if (status === 400 || status === 412 || status === 416 || status === 422
    || has('INVALID_ARGUMENT', 'INVALID_REQUEST', 'PARAMETER_UNKNOWN', 'OUT_OF_RANGE', 'FAILED_PRECONDITION')) {
    return new ApiError(400, 'GEMINI_BAD_REQUEST', `Gemini từ chối thông số yêu cầu${facts}. Kiểm tra model, định dạng đầu vào và cấu hình Text hoặc TTS trong Settings.`)
  }
  if (status === 404 || has('NOT_FOUND')) {
    return new ApiError(404, 'GEMINI_FAILED', `Không tìm thấy tài nguyên Gemini${facts}. Kiểm tra cấu hình trong Settings và thử lại.`)
  }
  return new ApiError(502, 'GEMINI_FAILED', `Gemini không xử lý được yêu cầu${facts}. Kiểm tra cấu hình trong Settings và thử lại.`)
}
