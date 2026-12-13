import type {Scene} from '../shared/contracts.ts'
import {ApiError} from './core.ts'

export function timing(
  questionSeconds: number, countdownSeconds: number, fps: number,
  spokenQuestion = 0, spokenAnswer = 0, word?: string, answerDelay = 0,
  questionGapSeconds?: number,
): Pick<Scene, 'durationFrames' | 'countdownStartFrame' | 'revealFrame'> {
  const maxDurationFrames = Math.round(questionSeconds * fps)
  const countdownStartFrame = Math.ceil(spokenQuestion * fps)
  const revealFrame = countdownStartFrame + Math.ceil(countdownSeconds * fps)
  const delayFrames = spokenAnswer > 0 ? Math.round(answerDelay * fps) : 0
  const answerFrames = delayFrames + Math.ceil(spokenAnswer * fps)
  const needed = revealFrame + Math.max(answerFrames, Math.ceil(fps / 2))
  if (needed > maxDurationFrames) {
    throw new ApiError(422, 'TIMELINE_TOO_SHORT',
      (word ? word + ' — ' : '') + 'Cần ít nhất ' + (Math.ceil(100 * needed / fps) / 100)
      + ' giây cho câu hỏi này. Tăng thời lượng mỗi câu hoặc giảm countdown/thời lượng giọng đọc.')
  }
  const durationFrames = questionGapSeconds !== undefined && spokenAnswer > 0
    ? Math.min(maxDurationFrames, Math.max(needed, revealFrame + answerFrames + Math.round(questionGapSeconds * fps)))
    : maxDurationFrames
  return {durationFrames, countdownStartFrame, revealFrame}
}
