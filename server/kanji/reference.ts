import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {z} from 'zod'
import {hiraganaSchema, kanjiEntrySchema} from '../../shared/contracts.ts'
import type {KanjiEntry} from '../../shared/contracts.ts'
import {rootDirectory} from '../core.ts'
import {countLocalStrokes} from './strokes.ts'

const rowSchema = z.tuple([z.number().int().positive(), z.string(), z.string(), z.string()])
const referenceFiles = ['Kanji_Master_5-18_Net_Viet(1).html', 'Kanji_Master_5-18_Net_Viet.html']

export function toHiragana(reading: string): string {
  return reading.normalize('NFKC').trim().replace(/^[~〜]+/, '').replace(/[ァ-ヶヽヾ]/g, char => {
    return String.fromCodePoint(char.codePointAt(0)! - 0x60)
  }).normalize('NFC')
}

export async function extractReferenceLibrary(directory = join(rootDirectory, 'reference')): Promise<KanjiEntry[]> {
  for (const filename of referenceFiles) {
    const html = await readFile(join(directory, filename), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (html === null) continue

    const literal = /\bconst\s+data\s*=\s*(\[\[[\s\S]*?\]\])\s*;/.exec(html)?.[1]
    if (!literal) throw new Error(`Không tìm thấy mảng từ vựng trong ${filename}.`)
    const rows = z.array(rowSchema).parse(JSON.parse(literal))
    const readingByWord = new Map<string, Set<string>>()
    for (const [, kanji, rawReading] of rows) {
      const readings = readingByWord.get(kanji) ?? new Set<string>()
      readings.add(hiraganaSchema.parse(toHiragana(rawReading)))
      readingByWord.set(kanji, readings)
    }

    return Promise.all(rows.map(async ([lesson, kanji, rawReading, meaning], index) => {
      const reading = toHiragana(rawReading)
      const alternates = [...(readingByWord.get(kanji) ?? [])].filter(value => value !== reading)
      return kanjiEntrySchema.parse({
        id: `reference-${index + 1}`, lesson, kanji, reading, meaning,
        characters: [...kanji], strokeCount: await countLocalStrokes(kanji),
        alternateReadings: alternates.length ? alternates : undefined,
      })
    }))
  }
  return []
}
