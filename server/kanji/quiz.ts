import {randomInt, randomUUID} from 'node:crypto'
import type {KanjiEntry, QuizQuestion} from '../../shared/contracts.ts'
import {ApiError} from '../core.ts'

function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index--) {
    const swapIndex = randomInt(index + 1)
    const prior = result[index]
    result[index] = result[swapIndex]
    result[swapIndex] = prior
  }
  return result
}

export function createQuiz(
  word: KanjiEntry,
  library: KanjiEntry[],
  optionsCount: number,
  needsReview = false,
  warning?: string,
): QuizQuestion {
  if (!Number.isInteger(optionsCount) || optionsCount < 2 || optionsCount > 4) {
    throw new ApiError(400, 'INVALID_QUIZ_OPTIONS', 'Mỗi câu hỏi phải có từ 2 đến 4 lựa chọn.')
  }
  const valid = new Set([word.reading, ...(word.alternateReadings ?? [])])
  for (const entry of library) {
    if (entry.kanji === word.kanji) {
      valid.add(entry.reading)
      for (const reading of entry.alternateReadings ?? []) valid.add(reading)
    }
  }

  const candidates = [...new Set(library.map(entry => entry.reading))].filter(reading => reading && !valid.has(reading))
  // Favor readings of similar length while randomizing equivalent choices.
  const distance = (candidate: string) => Math.abs([...candidate].length - [...word.reading].length)
  const distractors = shuffle(candidates).sort((a, b) => distance(a) - distance(b)).slice(0, optionsCount - 1)
  if (distractors.length < optionsCount - 1) {
    throw new ApiError(422, 'INSUFFICIENT_DISTRACTORS', `Không đủ cách đọc khác nhau cho từ ${word.kanji}. Hãy thêm từ vựng hoặc giảm số lựa chọn.`)
  }

  const options = shuffle([word.reading, ...distractors])
  return {id: randomUUID(), word, options, correctIndex: options.indexOf(word.reading), needsReview, warning}
}
