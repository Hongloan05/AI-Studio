import type { AudioEntry, KanjiEntry, StrokeCharacter } from '../../shared/contracts'
import { api } from './api'

export type KanjiImportFormat = 'json' | 'csv' | 'txt'

export function fetchKanjiList() {
  return api<KanjiEntry[]>('/kanji')
}

export function saveKanjiEntry(payload: Record<string, unknown>) {
  return api<KanjiEntry>('/kanji', 'POST', payload)
}

export function deleteKanjiEntry(id: string) {
  return api<{ ok: boolean }>('/kanji/' + encodeURIComponent(id), 'DELETE')
}

export function importKanjiEntries(format: KanjiImportFormat, content: string) {
  return api<{ added: number; skipped: number; unresolved: string[] }>('/kanji/import', 'POST', { format, content })
}

export function fetchKanjiStrokes(word: string) {
  return api<StrokeCharacter[]>('/kanji/strokes?word=' + encodeURIComponent(word))
}

export function fetchAudioLibrary() {
  return api<AudioEntry[]>('/audio/library')
}

export function generateAudioEntry(payload: {
  kind: AudioEntry['kind']
  text?: string
  regenerate?: boolean
  settings?: Record<string, unknown>
}) {
  return api<AudioEntry>('/audio/generate', 'POST', payload)
}

export function generateAudioBatch(kind: AudioEntry['kind'], texts: string[]) {
  return api<AudioEntry[]>('/audio/batch', 'POST', { kind, texts })
}

export function deleteAudioEntry(id: string) {
  return api<{ ok: boolean }>('/audio/library/' + encodeURIComponent(id), 'DELETE')
}
