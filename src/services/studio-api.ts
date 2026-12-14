import type { Analysis, VideoProps } from '../../shared/contracts'
import { api } from './api'
import type { RenderJob } from './jobs'

export function analyzeStudioPrompt(prompt: string) {
  return api<Analysis>('/prompt/analyze', 'POST', { prompt })
}

export function prepareStudioVideos(analysis: Analysis) {
  return api<VideoProps[]>('/video/prepare', 'POST', analysis)
}

export function enqueueStudioRender(analysis: Analysis) {
  return api<RenderJob[]>('/video/render', 'POST', analysis)
}
