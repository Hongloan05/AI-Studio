import { api } from './api'

export function checkBackendHealth() {
  return api<{ status: string; app: string }>('/health')
}

export async function downloadDesktopExecutable(): Promise<Blob> {
  const response = await fetch('/api/desktop/exe')
  if (!response.ok) {
    const payload = await response.json().catch(() => undefined)
    throw new Error(payload?.error?.message ?? 'Không thể tạo tệp KanjiAIStudio.exe (' + response.status + ').')
  }
  return response.blob()
}
