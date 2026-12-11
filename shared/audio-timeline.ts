import type {PromptConfig, Scene, VideoProps} from './contracts.ts'

export interface AudioCue {
  kind: 'question' | 'answer' | 'tick' | 'correct' | 'music'
  source: string
  startFrame: number
  endFrame: number
  volume: number
  loop: boolean
}

export const correctSoundDelaySeconds = 0.35

export function answerDelayFrames(fps: number, hasCorrectSound: boolean, hasAnswerAudio = true) {
  return hasCorrectSound && hasAnswerAudio ? Math.round(correctSoundDelaySeconds * fps) : 0
}

export function answerAudioStartFrame(scene: Pick<Scene, 'revealFrame' | 'durationFrames'>, fps: number, hasCorrectSound: boolean) {
  return Math.min(scene.durationFrames, scene.revealFrame + answerDelayFrames(fps, hasCorrectSound))
}

export function sceneAudioCues(scene: Scene, config: PromptConfig): AudioCue[] {
  const {theme, fps} = config
  const cues: AudioCue[] = []
  const append = (kind: AudioCue['kind'], source: string | undefined, startFrame: number, endFrame: number, volume: number) => {
    if (source && endFrame > startFrame) cues.push({kind, source, startFrame, endFrame, volume, loop: false})
  }

  const answerStart = answerAudioStartFrame(scene, fps, Boolean(theme.correctSound))
  append('question', scene.questionAudio, 0, scene.revealFrame, theme.questionVolume)
  append('answer', scene.answerAudio, answerStart, scene.durationFrames, theme.answerVolume)
  if (theme.countdownSound) {
    for (let start = scene.countdownStartFrame; start < scene.revealFrame; start += fps) {
      append('tick', theme.countdownSound, start, Math.min(start + fps, scene.revealFrame), theme.effectVolume)
    }
  }
  append('correct', theme.correctSound, scene.revealFrame, scene.durationFrames, theme.effectVolume)
  return cues
}

export function buildAudioTimeline({config, scenes}: VideoProps) {
  const {backgroundMusic, musicVolume} = config.theme
  const cues: AudioCue[] = []
  let durationFrames = 0
  for (const scene of scenes) {
    for (const cue of sceneAudioCues(scene, config)) {
      cues.push({...cue, startFrame: durationFrames + cue.startFrame, endFrame: durationFrames + cue.endFrame})
    }
    durationFrames += scene.durationFrames
  }
  if (backgroundMusic && durationFrames > 0) {
    cues.push({kind: 'music', source: backgroundMusic, startFrame: 0, endFrame: durationFrames, volume: musicVolume, loop: true})
  }
  return {durationFrames, cues}
}
