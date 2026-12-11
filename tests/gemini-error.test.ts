import assert from 'node:assert/strict'
import {test} from 'node:test'
import {geminiError} from '../server/ai/gemini-error.ts'

const testKey = 'TEST_ONLY_CREDENTIAL_93d7d'
const privatePrompt = 'private prompt text 256e'

test('legacy SDK identifies a 400 invalid API key from ErrorInfo in its JSON message', () => {
  const error = Object.assign(new Error(JSON.stringify({error: {
    code: 400, status: 'INVALID_ARGUMENT', message: `API key not valid: ${testKey}`,
    details: [{reason: 'API_KEY_INVALID', metadata: {prompt: privatePrompt}}],
  }})), {status: 400})
  const mapped = geminiError(error, testKey)
  assert.equal(mapped.status, 401)
  assert.equal(mapped.code, 'INVALID_API_KEY')
  assert.ok(!mapped.message.includes(testKey))
  assert.ok(!mapped.message.includes(privatePrompt))
})

test('legacy INVALID_ARGUMENT remains a request error and only reports known diagnostics', () => {
  const mapped = geminiError(new Error(`got status: INVALID_ARGUMENT. ${JSON.stringify({error: {
    code: 400, status: 'INVALID_ARGUMENT', message: `${privatePrompt} contains key=${testKey}`,
  }})}`), testKey)
  assert.equal(mapped.status, 400)
  assert.equal(mapped.code, 'GEMINI_BAD_REQUEST')
  assert.match(mapped.message, /HTTP 400 \/ INVALID_ARGUMENT/)
  assert.ok(!mapped.message.includes(testKey))
  assert.ok(!mapped.message.includes(privatePrompt))
})

test('Interactions SDK errors distinguish unauthorized access from project restrictions', () => {
  const denied = {statusCode: 403, error: {error: {code: 'permission_denied', message: 'Permission denied'}}}
  assert.equal(geminiError(denied, testKey).code, 'GEMINI_ACCESS_DENIED')
  assert.match(geminiError(denied, testKey).message, /HTTP 403 \/ PERMISSION_DENIED/)

  const restricted = {statusCode: 403, error: {error: {code: 'permission_denied', message: 'Your project has been denied access. Check verification or set up billing.'}}}
  assert.equal(geminiError(restricted, testKey).code, 'GEMINI_PROJECT_RESTRICTED')
  assert.equal(geminiError({error: {code: 'authentication'}}, testKey).code, 'INVALID_API_KEY')
})

test('key restriction, leaked key, and unrestricted key have different corrective actions', () => {
  const serviceBlocked = {statusCode: 403, error: {details: [{reason: 'API_KEY_SERVICE_BLOCKED'}], message: 'This API key is blocked.'}}
  assert.equal(geminiError(serviceBlocked, testKey).code, 'GEMINI_KEY_RESTRICTED')
  const leaked = geminiError(new Error('403 Your API key was reported as leaked.'), testKey)
  assert.equal(leaked.code, 'INVALID_API_KEY')
  assert.match(leaked.message, /Tạo khóa mới/)
  const unrestricted = geminiError(new Error('403 Unrestricted standard API keys are not allowed.'), testKey)
  assert.equal(unrestricted.code, 'GEMINI_KEY_RESTRICTED')
  assert.match(unrestricted.message, /giới hạn khóa cho Gemini API/)
})

test('billing, free tier eligibility, location, and quota are independently actionable', () => {
  assert.equal(geminiError({error: {code: 'payment_required'}}, testKey).code, 'GEMINI_BILLING_REQUIRED')
  assert.equal(geminiError({error: {code: 'failed_precondition', details: [{reason: 'BILLING_DISABLED'}]}}, testKey).code, 'GEMINI_BILLING_REQUIRED')
  assert.equal(geminiError({status: '403', message: 'The Gemini API free tier is not available for this project.'}, testKey).code, 'GEMINI_FREE_TIER_UNAVAILABLE')
  assert.equal(geminiError({status: 400, message: 'User location is not supported for the API use.'}, testKey).code, 'GEMINI_REGION_UNAVAILABLE')
  assert.equal(geminiError({error: {code: 'quota_exceeded'}}, testKey).code, 'QUOTA_EXCEEDED')
})

test('only known model errors are handled like model unavailability alongside transient and network errors', () => {
  assert.equal(geminiError({error: {code: 'model_not_found'}}, testKey).code, 'MODEL_UNAVAILABLE')
  assert.equal(geminiError({status: 400, message: 'This model is only supported in the Interactions API.'}, testKey).code, 'MODEL_UNAVAILABLE')
  assert.equal(geminiError({status: 404, error: {code: 'not_found', message: 'Interaction not found'}}, testKey).code, 'GEMINI_FAILED')
  assert.equal(geminiError({status: 503, message: 'The model is temporarily unavailable.'}, testKey).code, 'NETWORK_ERROR')
  const offline = new TypeError('fetch failed', {cause: {code: 'ENOTFOUND'}})
  assert.equal(geminiError(offline, testKey).code, 'NETWORK_ERROR')
})

test('generic failures are sanitized without reusing custom upstream reasons or causes', () => {
  const raw = {statusCode: 409, error: {code: 'UNKNOWN_UPSTREAM_CODE', reason: testKey, message: privatePrompt}, cause: {}}
  raw.cause = raw
  const mapped = geminiError(raw, testKey)
  assert.equal(mapped.code, 'GEMINI_FAILED')
  assert.match(mapped.message, /HTTP 409/)
  assert.doesNotMatch(mapped.message, /UNKNOWN_UPSTREAM_CODE/)
  assert.ok(!mapped.message.includes(testKey))
  assert.ok(!mapped.message.includes(privatePrompt))
  assert.equal(mapped.cause, undefined)
})
