import {randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export const rootDirectory = fileURLToPath(new URL('../', import.meta.url))
export const dataDirectory = resolve(rootDirectory, 'data')
export const origin = 'http://127.0.0.1:3001'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

export async function writeAtomic(path: string, content: string | Buffer) {
  await mkdir(dirname(path), {recursive: true})
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, content, {mode: 0o600})
    await rename(temporary, path)
  } finally {
    await rm(temporary, {force: true})
  }
}

export function writeJson(path: string, value: unknown) {
  return writeAtomic(path, JSON.stringify(value, null, 2) + '\n')
}
