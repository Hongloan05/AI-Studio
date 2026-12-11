import type { VideoProps } from './contracts.ts'

export const quizCompositionId = 'KanjiQuiz'

export function quizDimensions(video: VideoProps) {
  return {
    ...video.config.resolution,
    fps: video.config.fps,
    durationInFrames: Math.max(1, video.scenes.reduce((frames, scene) => frames + scene.durationFrames, 0)),
  }
}
