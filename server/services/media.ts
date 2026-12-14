import {spawn} from 'node:child_process'
import {access, lstat, realpath} from 'node:fs/promises'
import {dirname, resolve} from 'node:path'
import type {Response} from 'express'
import {ApiError} from '../core.ts'
import type {RenderQueue} from '../render/render-queue.ts'
import {resolveOutputDirectory} from '../settings.ts'

export async function sendMedia(response: Response, filePath: string) {
  await access(filePath).catch(() => {
    throw new ApiError(404, 'FILE_NOT_FOUND', 'Không tìm thấy tệp media.')
  })
  response.set('Access-Control-Allow-Origin', '*').sendFile(filePath)
}

export async function resolveOutputFile(filePath: string, missingMessage: string) {
  resolveOutputDirectory(dirname(filePath))
  const info = await lstat(filePath).catch(() => null)
  if (!info?.isFile() || !info.size) {
    throw new ApiError(404, 'FILE_NOT_FOUND', missingMessage)
  }
  const actual = await realpath(filePath)
  resolveOutputDirectory(dirname(actual))
  return actual
}

export function getJobOrThrow(queue: RenderQueue, id: string) {
  const job = queue.get(id)
  if (!job) throw new ApiError(404, 'JOB_NOT_FOUND', 'Không tìm thấy render job.')
  return job
}

export async function resolveCompletedJobFile(queue: RenderQueue, id: string) {
  const job = getJobOrThrow(queue, id)
  if (job.status !== 'completed' || !job.outputPath) {
    throw new ApiError(409, 'RENDER_INCOMPLETE', 'Video chưa xuất xong.')
  }
  return resolveOutputFile(job.outputPath, 'Không tìm thấy tệp MP4.')
}

export async function resolveCompletedBatchZip(queue: RenderQueue, batchId: string) {
  const jobs = queue.batch(batchId)
  if (!jobs.length) throw new ApiError(404, 'BATCH_NOT_FOUND', 'Không tìm thấy gói xuất video.')
  const archive = jobs.find((job) => job.archivePath)?.archivePath
  if (!archive || jobs.some((job) => job.status !== 'completed')) {
    throw new ApiError(409, 'RENDER_INCOMPLETE', 'Các video trong gói chưa xuất xong.')
  }
  return resolveOutputFile(archive, 'Không tìm thấy tệp ZIP tổng.')
}

export async function openFolderInExplorer(filePath: string) {
  if (process.platform !== 'win32') {
    throw new ApiError(400, 'WINDOWS_ONLY', 'Mở thư mục yêu cầu Windows Explorer.')
  }
  const explorer = spawn(resolve(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [dirname(filePath)], {
    detached: true,
    stdio: 'ignore',
  })
  await new Promise<void>((opened, reject) => {
    explorer.once('spawn', opened)
    explorer.once('error', reject)
  })
  explorer.unref()
}
