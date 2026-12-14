import type { ApiKeyHistoryItem, Settings } from '../../shared/contracts'
import { api } from './api'

export type GeminiModels = { text: string[]; tts: string[]; recommended?: { text: string; tts: string } }
export type GeminiConnectionTest = { ok: boolean; text: boolean; tts: boolean; textModel?: string; ttsModel?: string }

export function fetchSettings() {
  return api<Settings>('/settings')
}

export function saveSettings(patch: Record<string, unknown>) {
  return api<Settings>('/settings', 'POST', patch)
}

export function removeGeminiKey() {
  return api<Settings>('/gemini/key', 'DELETE')
}

export function fetchGeminiKeyHistory() {
  return api<ApiKeyHistoryItem[]>('/gemini/keys')
}

export function revealGeminiKey(id: string) {
  return api<{ id: string; key: string }>('/gemini/keys/' + encodeURIComponent(id) + '/reveal', 'POST')
}

export function checkGeminiHistoryKey(id: string) {
  return api<ApiKeyHistoryItem>('/gemini/keys/' + encodeURIComponent(id) + '/check', 'POST')
}

export function checkAllGeminiHistoryKeys() {
  return api<ApiKeyHistoryItem[]>('/gemini/keys/check-all', 'POST')
}

export function activateGeminiHistoryKey(id: string) {
  return api<{ settings: Settings; keys: ApiKeyHistoryItem[] }>('/gemini/keys/' + encodeURIComponent(id) + '/use', 'POST')
}

export function deleteGeminiHistoryKey(id: string) {
  return api<{ settings: Settings; keys: ApiKeyHistoryItem[] }>('/gemini/keys/' + encodeURIComponent(id), 'DELETE')
}

export function checkGeminiKey(apiKey?: string) {
  return api<{ ok: boolean }>('/gemini/check-key', 'POST', apiKey ? { apiKey } : {})
}

export function fetchGeminiModels(apiKey?: string) {
  return apiKey
    ? api<GeminiModels>('/gemini/models', 'POST', { apiKey })
    : api<GeminiModels>('/gemini/models')
}

export function testGeminiConnection(payload: Record<string, unknown>) {
  return api<GeminiConnectionTest>('/gemini/test', 'POST', payload)
}
