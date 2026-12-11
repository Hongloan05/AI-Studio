import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {StrokeCharacter} from '../../shared/contracts.ts'
import {dataDirectory, rootDirectory, writeAtomic} from '../core.ts'

export const isKanji = (character: string) => /^\p{Script=Han}$/u.test(character)
const bundledDirectory = join(rootDirectory, 'public', 'kanjivg')
const cacheDirectory = join(dataDirectory, 'kanjivg')
const origin = 'https://raw.githubusercontent.com/KanjiVG/kanjivg/r20260714/kanji/'
const requests = new Map<string, Promise<string[]>>()
const missing = new Set<string>()
const maxSvgSize = 256_000
const waiting: Array<() => void> = []
let activeDownloads = 0

function characterCode(character: string) {
  return character.codePointAt(0)!.toString(16).padStart(5, '0')
}

export function extractStrokePaths(svg: string, code: string): string[] {
  if (!/^[a-f0-9]{5,6}$/.test(code) || !svg.includes(`id="kvg:StrokePaths_${code}"`) || svg.length > maxSvgSize) return []

  const paths = new Map<number, string>()
  const strokeId = new RegExp(`\\bid="kvg:${code}-s(\\d+)"`)
  for (const [element] of svg.matchAll(/<path\b[^>]*>/g)) {
    const number = Number(element.match(strokeId)?.[1])
    const data = element.match(/\sd="([^"]+)"/)?.[1]
    if (number > 0 && data && /^[Mm][MmZzLlHhVvCcSsQqTtAaEe0-9+.,\s-]+$/.test(data)) {
      if (paths.has(number)) return []
      paths.set(number, data)
    }
  }

  const ordered = Array.from({length: paths.size}, (_, index) => paths.get(index + 1))
  return ordered.every(path => path !== undefined) ? ordered as string[] : []
}

async function localPaths(code: string): Promise<string[]> {
  for (const directory of [bundledDirectory, cacheDirectory]) {
    const paths = await readFile(join(directory, `${code}.svg`), 'utf8')
      .then(svg => extractStrokePaths(svg, code), () => [])
    if (paths.length) return paths
  }
  return []
}

export async function countLocalStrokes(word: string): Promise<number | undefined> {
  const characters = [...word].filter(isKanji)
  if (!characters.length) return undefined
  const counts = await Promise.all(characters.map(async character => {
    return (await localPaths(characterCode(character))).length
  }))
  return counts.every(Boolean) ? counts.reduce((sum, count) => sum + count, 0) : undefined
}

async function downloadPaths(code: string): Promise<string[]> {
  if (activeDownloads >= 6) await new Promise<void>(resolve => waiting.push(resolve))
  else activeDownloads++
  try {
    const response = await fetch(`${origin}${code}.svg`, {
      signal: AbortSignal.timeout(7_000),
      redirect: 'error',
    })
    if (!response.ok) {
      if (response.status === 404) missing.add(code)
      return []
    }
    const size = Number(response.headers.get('content-length'))
    if (size > maxSvgSize) return []
    const svg = await response.text()
    const paths = extractStrokePaths(svg, code)
    if (!paths.length) return []

    await writeAtomic(join(cacheDirectory, `${code}.svg`), svg).catch(() => undefined)
    return paths
  } catch {
    return []
  } finally {
    const next = waiting.shift()
    if (next) next()
    else activeDownloads--
  }
}

async function characterPaths(character: string): Promise<string[]> {
  if (!isKanji(character)) return []
  const code = characterCode(character)
  const cached = await localPaths(code)
  if (cached.length || missing.has(code)) return cached
  const active = requests.get(code)
  if (active) return active

  const request = downloadPaths(code).finally(() => requests.delete(code))
  requests.set(code, request)
  return request
}

export async function loadStrokes(word: string): Promise<StrokeCharacter[]> {
  return Promise.all([...word].map(async character => ({
    character,
    paths: await characterPaths(character),
  })))
}
