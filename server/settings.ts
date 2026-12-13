import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readFile, rm} from 'node:fs/promises'
import {isAbsolute, relative, resolve, sep} from 'node:path'
import {z} from 'zod'
import {defaultTheme, keyHealthStatusSchema, settingsSchema} from '../shared/contracts.ts'
import type {ApiKeyHistoryItem, KeyHealthStatus, Settings} from '../shared/contracts.ts'
import {ApiError, dataDirectory, readJson, rootDirectory, writeAtomic, writeJson} from './core.ts'

export const defaultSettings: Settings = {
  hasApiKey: false, textModel: '', ttsModel: '', voice: 'Kore',
  voiceInstruction: 'Read only the provided Japanese text. Speak naturally in standard Japanese with clear pronunciation, appropriate pitch accent, and a moderate pace suitable for Japanese language learners. Do not add explanations or additional words.',
  questionText: 'これはなんですか？', secondsPerQuestion: 10, countdownSeconds: 5, optionsCount: 4,
  questionGapSeconds: 0.5,
  resolution: {width: 1080, height: 1920}, fps: 30, voiceEnabled: true, answerVoice: true,
  answerSuffix: false, answerRepeat: 1, answerRepeatGapSeconds: 0.5, audioCacheEnabled: true, strokeAnimation: false,
  renderConcurrency: 1, outputDirectory: 'output', theme: defaultTheme,
}
export const settingsPatchSchema = settingsSchema.omit({hasApiKey: true}).partial().extend({
  apiKey: z.string().trim().min(8).max(300).regex(/^[A-Za-z0-9._-]+$/).optional(),
})
type SettingsPatch = z.infer<typeof settingsPatchSchema>
const storedKeyHistorySchema = z.array(z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  addedAt: z.string(),
  lastUsedAt: z.string(),
  lastCheckedAt: z.string().optional(),
  status: keyHealthStatusSchema.default('unknown'),
  statusMessage: z.string().optional(),
  testedModel: z.string().optional(),
}))
type StoredKeyEntry = z.infer<typeof storedKeyHistorySchema>[number]

const settingsFile = resolve(dataDirectory, 'settings.json')
const keyFile = resolve(dataDirectory, 'gemini.dpapi')
const keyHistoryFile = resolve(dataDirectory, 'gemini-history.dpapi')
const MAX_HISTORY_KEYS = 50
let settingsWrite = Promise.resolve()

function enqueueSettingsWork<T>(work: () => Promise<T>): Promise<T> {
  const next = settingsWrite.catch(() => undefined).then(work)
  settingsWrite = next.then(() => undefined, () => undefined)
  return next
}

export function resolveOutputDirectory(value: string) {
  const directory = resolve(rootDirectory, value)
  const rel = relative(resolve(rootDirectory, 'output'), directory)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new ApiError(400, 'INVALID_OUTPUT_DIRECTORY', 'Chọn thư mục output hoặc một thư mục con của output trong project.')
  }
  return directory
}

function protectKey(value: string, decrypt: boolean): Promise<string> {
  if (process.platform !== 'win32') {
    throw new ApiError(500, 'KEY_STORE_UNAVAILABLE', 'Kho khóa Gemini yêu cầu Windows DPAPI.')
  }
  const command = decrypt
    ? '$value = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString $value; [Console]::Write([System.Net.NetworkCredential]::new("", $secure).Password)'
    : '$value = [Console]::In.ReadToEnd(); ConvertFrom-SecureString (ConvertTo-SecureString $value -AsPlainText -Force)'
  return new Promise((resolveKey, reject) => {
    const windows = process.env.SystemRoot ?? 'C:\\Windows'
    const child = spawn(resolve(windows, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']})
    const error = new ApiError(500, 'KEY_STORE_UNAVAILABLE', 'Không truy cập được kho khóa Gemini của tài khoản Windows hiện tại.')
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (data: string) => { output += data })
    child.stdin.on('error', () => reject(error))
    child.on('error', () => reject(error))
    child.on('close', (code) => code === 0 && output.trim() ? resolveKey(output.trim()) : reject(error))
    child.stdin.end(value)
  })
}

async function readEncryptedFile(file: string): Promise<string> {
  try {
    return (await readFile(file, 'utf8')).trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

export async function getKey() {
  const key = await readEncryptedFile(keyFile)
  return key ? protectKey(key, true) : ''
}

export function maskApiKey(key: string) {
  if (key.length >= 12) return `${key.slice(0, 6)}••••••${key.slice(-4)}`
  if (key.length >= 6) return `${key.slice(0, 2)}••••${key.slice(-2)}`
  return '••••'
}

async function readHistoryEntriesLocked(): Promise<StoredKeyEntry[]> {
  const cipher = await readEncryptedFile(keyHistoryFile)
  if (!cipher) return []
  try {
    const raw = await protectKey(cipher, true)
    return storedKeyHistorySchema.parse(JSON.parse(raw))
  } catch {
    return []
  }
}

async function writeHistoryEntriesLocked(entries: StoredKeyEntry[]) {
  const trimmed = entries.slice(0, MAX_HISTORY_KEYS)
  if (!trimmed.length) {
    await rm(keyHistoryFile, {force: true})
    return
  }
  const cipher = await protectKey(JSON.stringify(trimmed), false)
  await writeAtomic(keyHistoryFile, cipher)
}

function upsertHistoryEntry(entries: StoredKeyEntry[], key: string): {entries: StoredKeyEntry[]; updated: boolean} {
  const now = new Date().toISOString()
  const index = entries.findIndex(item => item.key === key)
  if (index >= 0) {
    const current = entries[index]
    const next = [{...current, lastUsedAt: now}, ...entries.filter((_, position) => position !== index)]
    return {entries: next, updated: true}
  }
  return {
    entries: [{id: randomUUID(), key, addedAt: now, lastUsedAt: now, status: 'unknown'}, ...entries],
    updated: true,
  }
}

function toPublicHistory(entries: StoredKeyEntry[], activeKey: string): ApiKeyHistoryItem[] {
  return entries.map(({id, key, addedAt, lastUsedAt, lastCheckedAt, status, statusMessage, testedModel}) => ({
    id,
    masked: maskApiKey(key),
    active: Boolean(activeKey) && key === activeKey,
    addedAt,
    lastUsedAt,
    ...(lastCheckedAt ? {lastCheckedAt} : {}),
    status,
    ...(statusMessage ? {statusMessage} : {}),
    ...(testedModel ? {testedModel} : {}),
  }))
}

async function syncActiveKeyIntoHistoryLocked(): Promise<{entries: StoredKeyEntry[]; activeKey: string}> {
  const [entries, encryptedActive] = await Promise.all([readHistoryEntriesLocked(), readEncryptedFile(keyFile)])
  const activeKey = encryptedActive ? await protectKey(encryptedActive, true) : ''
  if (activeKey && !entries.some(item => item.key === activeKey)) {
    const merged = upsertHistoryEntry(entries, activeKey).entries
    await writeHistoryEntriesLocked(merged)
    return {entries: merged, activeKey}
  }
  return {entries, activeKey}
}

async function readSettingsUnlocked(): Promise<Settings> {
  const [persisted, encrypted] = await Promise.all([readJson(settingsFile, {}), readEncryptedFile(keyFile)])
  return settingsSchema.parse({...defaultSettings, ...persisted, hasApiKey: Boolean(encrypted)})
}

export function getSettings(): Promise<Settings> {
  return readSettingsUnlocked()
}

export function saveSettings(patch: SettingsPatch) {
  const {apiKey, ...values} = patch
  return enqueueSettingsWork(async () => {
    const {hasApiKey: previousKey, ...previous} = await readSettingsUnlocked()
    const next = {...previous, ...values}
    resolveOutputDirectory(next.outputDirectory)
    if (apiKey) {
      await writeAtomic(keyFile, await protectKey(apiKey, false))
      if (process.platform === 'win32') {
        const entries = await readHistoryEntriesLocked()
        const {entries: updated} = upsertHistoryEntry(entries, apiKey)
        await writeHistoryEntriesLocked(updated)
      }
    }
    await writeJson(settingsFile, next)
    return {...next, hasApiKey: Boolean(apiKey) || previousKey}
  })
}

export async function removeKey() {
  await enqueueSettingsWork(() => rm(keyFile, {force: true}))
  return readSettingsUnlocked()
}

export function listKeyHistory(): Promise<ApiKeyHistoryItem[]> {
  return enqueueSettingsWork(async () => {
    if (process.platform !== 'win32') return []
    const {entries, activeKey} = await syncActiveKeyIntoHistoryLocked()
    return toPublicHistory(entries, activeKey)
  })
}

export function revealHistoryKey(id: string): Promise<{id: string; key: string}> {
  return enqueueSettingsWork(async () => {
    const {entries} = await syncActiveKeyIntoHistoryLocked()
    const entry = entries.find(item => item.id === id)
    if (!entry) throw new ApiError(404, 'KEY_NOT_FOUND', 'Không tìm thấy API Key trong lịch sử.')
    return {id: entry.id, key: entry.key}
  })
}

export function getHistoryKeySecret(id: string): Promise<string> {
  return revealHistoryKey(id).then(item => item.key)
}

export function getAllHistoryKeySecrets(): Promise<Array<{id: string; key: string}>> {
  return enqueueSettingsWork(async () => {
    if (process.platform !== 'win32') return []
    const {entries} = await syncActiveKeyIntoHistoryLocked()
    return entries.map(({id, key}) => ({id, key}))
  })
}

export function activateHistoryKey(id: string): Promise<{settings: Settings; keys: ApiKeyHistoryItem[]}> {
  return enqueueSettingsWork(async () => {
    const {entries} = await syncActiveKeyIntoHistoryLocked()
    const entry = entries.find(item => item.id === id)
    if (!entry) throw new ApiError(404, 'KEY_NOT_FOUND', 'Không tìm thấy API Key trong lịch sử.')
    await writeAtomic(keyFile, await protectKey(entry.key, false))
    const {entries: updated} = upsertHistoryEntry(entries, entry.key)
    await writeHistoryEntriesLocked(updated)
    return {settings: await readSettingsUnlocked(), keys: toPublicHistory(updated, entry.key)}
  })
}

export function deleteHistoryKey(id: string): Promise<{settings: Settings; keys: ApiKeyHistoryItem[]}> {
  return enqueueSettingsWork(async () => {
    const {entries, activeKey} = await syncActiveKeyIntoHistoryLocked()
    const entry = entries.find(item => item.id === id)
    if (!entry) throw new ApiError(404, 'KEY_NOT_FOUND', 'Không tìm thấy API Key trong lịch sử.')
    const remaining = entries.filter(item => item.id !== id)
    let nextActive = activeKey
    if (activeKey && entry.key === activeKey) {
      await rm(keyFile, {force: true})
      nextActive = ''
    }
    await writeHistoryEntriesLocked(remaining)
    return {settings: await readSettingsUnlocked(), keys: toPublicHistory(remaining, nextActive)}
  })
}

export function recordHistoryKeyCheck(
  id: string,
  result: {status: KeyHealthStatus; statusMessage: string; testedModel?: string},
): Promise<ApiKeyHistoryItem | undefined> {
  return enqueueSettingsWork(async () => {
    const {entries, activeKey} = await syncActiveKeyIntoHistoryLocked()
    const index = entries.findIndex(item => item.id === id)
    if (index < 0) return undefined
    const checkedAt = new Date().toISOString()
    entries[index] = {
      ...entries[index],
      lastCheckedAt: checkedAt,
      status: result.status,
      statusMessage: result.statusMessage,
      testedModel: result.testedModel,
    }
    await writeHistoryEntriesLocked(entries)
    return toPublicHistory([entries[index]], activeKey)[0]
  })
}
