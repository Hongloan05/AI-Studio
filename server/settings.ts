import {spawn} from 'node:child_process'
import {readFile, rm} from 'node:fs/promises'
import {isAbsolute, relative, resolve, sep} from 'node:path'
import {z} from 'zod'
import {defaultTheme, settingsSchema} from '../shared/contracts.ts'
import type {Settings} from '../shared/contracts.ts'
import {ApiError, dataDirectory, readJson, rootDirectory, writeAtomic, writeJson} from './core.ts'

export const defaultSettings: Settings = {
  hasApiKey: false, textModel: '', ttsModel: '', voice: 'Kore',
  voiceInstruction: 'Read only the provided Japanese text. Speak naturally in standard Japanese with clear pronunciation, appropriate pitch accent, and a moderate pace suitable for Japanese language learners. Do not add explanations or additional words.',
  questionText: 'これはなんですか？', secondsPerQuestion: 10, countdownSeconds: 5, optionsCount: 3,
  resolution: {width: 1080, height: 1920}, fps: 30, voiceEnabled: true, answerVoice: true,
  answerSuffix: false, answerRepeat: 1, audioCacheEnabled: true, strokeAnimation: false,
  renderConcurrency: 1, outputDirectory: 'output', theme: defaultTheme,
}
export const settingsPatchSchema = settingsSchema.omit({hasApiKey: true}).partial().extend({
  apiKey: z.string().trim().min(8).max(300).regex(/^[A-Za-z0-9._-]+$/).optional(),
})
type SettingsPatch = z.infer<typeof settingsPatchSchema>
const settingsFile = resolve(dataDirectory, 'settings.json')
const keyFile = resolve(dataDirectory, 'gemini.dpapi')
let settingsWrite = Promise.resolve()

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

async function encryptedKey() {
  try {
    return (await readFile(keyFile, 'utf8')).trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

export async function getKey() {
  const key = await encryptedKey()
  return key ? protectKey(key, true) : ''
}

export async function getSettings(): Promise<Settings> {
  const [persisted, encrypted] = await Promise.all([readJson(settingsFile, {}), encryptedKey()])
  return settingsSchema.parse({...defaultSettings, ...persisted, hasApiKey: Boolean(encrypted)})
}

export async function saveSettings(patch: SettingsPatch) {
  const {apiKey, ...values} = patch
  const save = settingsWrite.then(async () => {
    const {hasApiKey: previousKey, ...previous} = await getSettings()
    const next = {...previous, ...values}
    resolveOutputDirectory(next.outputDirectory)
    if (apiKey) await writeAtomic(keyFile, await protectKey(apiKey, false))
    await writeJson(settingsFile, next)
    return {...next, hasApiKey: Boolean(apiKey) || previousKey}
  })
  settingsWrite = save.then(() => undefined, () => undefined)
  return save
}

export async function removeKey() {
  const remove = settingsWrite.then(() => rm(keyFile, {force: true}))
  settingsWrite = remove.then(() => undefined, () => undefined)
  await remove
  return getSettings()
}
