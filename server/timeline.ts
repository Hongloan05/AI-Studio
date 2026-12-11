import type {Scene} from '../shared/contracts.ts'
import {ApiError} from './core.ts'

export function timing(
  questionSeconds: number, countdownSeconds: number, fps: number,
  spokenQuestion = 0, spokenAnswer = 0, word?: string, answerDelay = 0,
): Pick<Scene, 'durationFrames' | 'countdownStartFrame' | 'revealFrame'> {
  const durationFrames = Math.round(questionSeconds * fps)
  const countdownStartFrame = Math.ceil(spokenQuestion * fps)
  const revealFrame = countdownStartFrame + Math.ceil(countdownSeconds * fps)
  const delayFrames = spokenAnswer > 0 ? Math.round(answerDelay * fps) : 0
  const needed = revealFrame + Math.max(delayFrames + Math.ceil(spokenAnswer * fps), Math.ceil(fps / 2))
  if (needed > durationFrames) {
    throw new ApiError(422, 'TIMELINE_TOO_SHORT',
      (word ? word + ' — ' : '') + 'Cần ít nhất ' + (Math.ceil(100 * needed / fps) / 100)
      + ' giây cho câu hỏi này. Tăng thời lượng mỗi câu hoặc giảm countdown/thời lượng giọng đọc.')
  }
  return {durationFrames, countdownStartFrame, revealFrame}
}
