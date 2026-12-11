export class ApiError extends Error {
  readonly code: string

  constructor(message: string, code: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch('/api' + path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('Không kết nối được backend local. Kiểm tra tiến trình chạy ứng dụng.', 'NETWORK')
  }

  if (response.status === 204) return undefined as T
  const payload = await response.json().catch(() => undefined)
  if (!response.ok || payload === undefined) {
    throw new ApiError(
      payload?.error?.message ?? 'Backend local không trả về dữ liệu hợp lệ (' + response.status + ').',
      payload?.error?.code ?? 'HTTP_' + response.status,
    )
  }
  return payload as T
}

export function getError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = +(seconds % 60).toFixed(2)
  return minutes ? String(minutes) + 'p ' + String(remainder) + 's' : String(remainder) + 's'
}
