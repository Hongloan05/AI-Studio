import { api } from './api'
import type { RenderJob } from './jobs'

export function fetchRenderJobs() {
  return api<RenderJob[]>('/render/jobs')
}

export function fetchRenderJob(id: string) {
  return api<RenderJob>('/render/jobs/' + encodeURIComponent(id))
}

export function runRenderJobCommand(id: string, command: 'cancel' | 'retry') {
  return api<RenderJob>('/render/jobs/' + encodeURIComponent(id) + '/' + command, 'POST')
}

export function openRenderJobFolder(id: string) {
  return api<{ ok: boolean }>('/render/jobs/' + encodeURIComponent(id) + '/open', 'POST')
}

export function getRenderJobVideoUrl(id: string, download = false) {
  return '/api/render/jobs/' + encodeURIComponent(id) + '/video' + (download ? '?download=1' : '')
}

export function getBatchZipUrl(batchId: string, download = false) {
  return '/api/render/batches/' + encodeURIComponent(batchId) + '/zip' + (download ? '?download=1' : '')
}
