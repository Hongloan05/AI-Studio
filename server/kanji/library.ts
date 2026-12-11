import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {z} from 'zod'
import {kanjiEntrySchema} from '../../shared/contracts.ts'
import type {KanjiEntry} from '../../shared/contracts.ts'
import {ApiError, dataDirectory, writeJson} from '../core.ts'
import {extractReferenceLibrary, toHiragana} from './reference.ts'
import {countLocalStrokes} from './strokes.ts'

const libraryFile = join(dataDirectory, 'kanji.json')
const seedFile = join(dataDirectory, 'kanji.seed.json')
const entriesSchema = z.array(kanjiEntrySchema)
export const kanjiInputSchema = kanjiEntrySchema.omit({characters: true, strokeCount: true}).extend({
  id: kanjiEntrySchema.shape.id.optional(),
  meaning: kanjiEntrySchema.shape.meaning.default(''),
})
export const kanjiImportFormat = z.enum(['json', 'csv', 'txt'])
type ImportFormat = z.infer<typeof kanjiImportFormat>
type ImportCandidate = Omit<z.input<typeof kanjiInputSchema>, 'id' | 'reading'> & {reading?: string}

async function readLibrary(path: string): Promise<KanjiEntry[] | null> {
  try {
    return entriesSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function listKanji(): Promise<KanjiEntry[]> {
  return await readLibrary(libraryFile) ?? await readLibrary(seedFile) ?? await extractReferenceLibrary()
}

let pending: Promise<unknown> = Promise.resolve()
function mutateLibrary<T>(mutate: (entries: KanjiEntry[]) => Promise<T>): Promise<T> {
  const operation = pending.then(async () => {
    const entries = await listKanji()
    const result = await mutate(entries)
    await writeJson(libraryFile, entries)
    return result
  })
  pending = operation.catch(() => undefined)
  return operation
}

async function buildEntry(input: z.input<typeof kanjiInputSchema>, previous?: KanjiEntry) {
  const entry = kanjiInputSchema.parse(input)
  return kanjiEntrySchema.parse({
    ...entry,
    id: entry.id ?? randomUUID(),
    characters: [...entry.kanji],
    strokeCount: previous?.kanji === entry.kanji && previous.strokeCount
      ? previous.strokeCount : await countLocalStrokes(entry.kanji),
    alternateReadings: entry.alternateReadings?.filter(reading => reading !== entry.reading),
  })
}

export async function saveKanji(input: z.input<typeof kanjiInputSchema>): Promise<KanjiEntry> {
  return mutateLibrary(async entries => {
    const index = input.id ? entries.findIndex(entry => entry.id === input.id) : -1
    if (input.id && index < 0) throw new ApiError(404, 'KANJI_NOT_FOUND', 'Không tìm thấy từ vựng này.')
    const entry = await buildEntry(input, entries[index])
    if (index < 0) entries.push(entry)
    else entries[index] = entry
    return entry
  })
}

export async function deleteKanji(id: string): Promise<void> {
  await mutateLibrary(async entries => {
    const index = entries.findIndex(entry => entry.id === id)
    if (index < 0) throw new ApiError(404, 'KANJI_NOT_FOUND', 'Không tìm thấy từ vựng này.')
    entries.splice(index, 1)
  })
}

function parseCsv(content: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let closed = false
  for (let index = 0; index < content.length; index++) {
    const character = content[index]
    if (character === '"') {
      if (quoted && content[index + 1] === '"') {
        cell += '"'
        index++
      } else if (!quoted && (cell !== '' || closed)) {
        throw new ApiError(400, 'IMPORT_CSV_INVALID', 'Dấu ngoặc kép không đúng vị trí trong CSV.')
      } else {
        quoted = !quoted
        closed = !quoted
      }
    } else if (!quoted && (character === ',' || character === '\n' || character === '\r')) {
      row.push(cell.trim())
      cell = ''
      closed = false
      if (character !== ',') {
        if (row.some(Boolean)) rows.push(row)
        if (character === '\r' && content[index + 1] === '\n') index++
        row = []
      }
    } else if (!closed) cell += character
    else if (!/\s/.test(character)) throw new ApiError(400, 'IMPORT_CSV_INVALID', 'CSV có dữ liệu sau dấu ngoặc kép đóng.')
  }
  if (quoted) throw new ApiError(400, 'IMPORT_CSV_INVALID', 'CSV có trường chưa đóng dấu ngoặc kép.')
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

const jsonImportSchema = z.array(z.union([
  z.string(),
  kanjiInputSchema.omit({id: true}).extend({reading: z.string().optional()}),
])).max(5_000)

export function parseKanjiImport(format: ImportFormat, content: string): ImportCandidate[] {
  content = content.replace(/^\uFEFF/, '').trim()
  if (format === 'json') {
    let value: unknown
    try {
      value = JSON.parse(content)
    } catch {
      throw new ApiError(400, 'IMPORT_JSON_INVALID', 'Tệp JSON không đúng định dạng.')
    }
    return jsonImportSchema.parse(value).map(item => typeof item === 'string' ? {kanji: item.trim()} : item)
  }

  if (format === 'txt') {
    return content.split(/\r?\n/).flatMap(line => {
      if (line.includes('\t')) {
        const [kanji = '', reading, meaning, lesson] = line.split('\t').map(part => part.trim())
        return kanji ? [{kanji, reading, meaning, lesson: lesson ? Number(lesson) : undefined}] : []
      }
      return line.split(/[,、，;\s]+/).filter(Boolean).map(kanji => ({kanji}))
    })
  }

  const [first, ...remaining] = parseCsv(content)
  if (!first) return []
  const headers = first.map(name => name.toLowerCase())
  const kanjiIndex = headers.findIndex(name => ['kanji', 'word', 'từ', 'từ vựng'].includes(name))
  const header = kanjiIndex >= 0
  const readingIndex = header ? headers.findIndex(name => ['reading', 'hiragana', 'cách đọc'].includes(name)) : 1
  const meaningIndex = header ? headers.findIndex(name => ['meaning', 'nghĩa'].includes(name)) : 2
  const lessonIndex = header ? headers.findIndex(name => ['lesson', 'bài'].includes(name)) : 3
  const rows = header ? remaining : [first, ...remaining]
  return rows.map(row => ({
    kanji: row[header ? kanjiIndex : 0] ?? '',
    reading: row[readingIndex],
    meaning: row[meaningIndex],
    lesson: row[lessonIndex] ? Number(row[lessonIndex]) : undefined,
  }))
}

export async function importKanji(format: ImportFormat, content: string) {
  const candidates = parseKanjiImport(format, content)
  if (candidates.length > 5_000) throw new ApiError(400, 'IMPORT_TOO_LARGE', 'Mỗi lượt nhập hỗ trợ tối đa 5000 từ.')
  return mutateLibrary(async entries => {
    let added = 0
    let skipped = 0
    const unresolved = new Set<string>()
    const identity = (word: ImportCandidate & {reading: string}) => `${word.kanji}\u0000${word.reading}\u0000${word.lesson ?? ''}`
    const existing = new Set(entries.map(identity))
    const knownWords = new Set(entries.map(entry => entry.kanji))

    for (const candidate of candidates) {
      const reading = candidate.reading && toHiragana(candidate.reading)
      if (!reading) {
        const kanji = kanjiEntrySchema.shape.kanji.parse(candidate.kanji)
        if (!knownWords.has(kanji)) unresolved.add(kanji)
        skipped++
        continue
      }

      const parsed = kanjiInputSchema.parse({...candidate, reading})
      const key = identity(parsed)
      if (existing.has(key)) {
        skipped++
        continue
      }
      const entry = await buildEntry(parsed)
      entries.push(entry)
      added++
      existing.add(key)
      knownWords.add(entry.kanji)
      unresolved.delete(entry.kanji)
    }
    return {added, skipped, unresolved: [...unresolved]}
  })
}
