export const statusLabels = {
  pending: 'Đang chờ',
  preparing: 'Đang chuẩn bị',
  'generating-audio': 'Đang tạo âm thanh',
  rendering: 'Đang kết xuất',
  completed: 'Hoàn thành',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
}

export interface RenderJob {
  id: string
  videoIndex: number
  batchId?: string
  batchTotal?: number
  status: keyof typeof statusLabels
  progress: number
  message: string
  outputPath?: string
  fileName?: string
  archivePath?: string
  archiveFileName?: string
  createdAt: string
  updatedAt: string
  error?: string
  media?: { width: number; height: number; fps: number; duration: number; hasAudio: boolean; size: number }
}

export type QueueGroup =
  | { kind: 'single'; job: RenderJob }
  | {
      kind: 'batch'
      batchId: string
      total: number
      createdAt: string
      items: RenderJob[]
      completedCount: number
      activeCount: number
      failedCount: number
      progress: number
      archiveFileName?: string
      archivePath?: string
      status: 'active' | 'completed' | 'failed'
    }

const activeStatuses = new Set<RenderJob['status']>(['pending', 'preparing', 'generating-audio', 'rendering'])

export function isJobActive(status: RenderJob['status']) {
  return activeStatuses.has(status)
}

export function groupQueueItems(jobs: RenderJob[]): QueueGroup[] {
  const batches = new Map<string, RenderJob[]>()
  for (const job of jobs) {
    if (!job.batchId) continue
    const list = batches.get(job.batchId) ?? []
    list.push(job)
    batches.set(job.batchId, list)
  }

  const seenBatches = new Set<string>()
  const groups: QueueGroup[] = []

  for (const job of jobs) {
    if (!job.batchId || ((job.batchTotal ?? 0) <= 1 && (batches.get(job.batchId)?.length ?? 0) <= 1)) {
      groups.push({ kind: 'single', job })
      continue
    }
    if (seenBatches.has(job.batchId)) continue
    seenBatches.add(job.batchId)

    const items = [...(batches.get(job.batchId) ?? [job])].sort((a, b) => a.videoIndex - b.videoIndex)
    const total = Math.max(items[0]?.batchTotal ?? 0, items.length)
    const completedCount = items.filter((item) => item.status === 'completed').length
    const activeCount = items.filter((item) => isJobActive(item.status)).length
    const failedCount = items.filter((item) => item.status === 'failed' || item.status === 'cancelled').length
    const archiveHolder = items.find((item) => item.archiveFileName && item.archivePath) ?? items.find((item) => item.archiveFileName)
    const allComplete = completedCount === total && Boolean(archiveHolder?.archiveFileName)

    const totalProgress = items.reduce((sum, item) => sum + (item.status === 'completed' ? 100 : item.progress), 0)
    const progress = allComplete ? 100 : Math.min(99, Math.round(totalProgress / Math.max(1, total)))
    const status = allComplete ? 'completed' : activeCount > 0 ? 'active' : failedCount > 0 ? 'failed' : 'active'

    groups.push({
      kind: 'batch',
      batchId: job.batchId,
      total,
      createdAt: items[0]?.createdAt ?? job.createdAt,
      items,
      completedCount,
      activeCount,
      failedCount,
      progress,
      archiveFileName: archiveHolder?.archiveFileName,
      archivePath: archiveHolder?.archivePath,
      status,
    })
  }

  return groups
}

export type QueueBucket = 'running' | 'completed' | 'paused'

export function partitionQueueGroups(groups: readonly QueueGroup[]): Record<QueueBucket, QueueGroup[]> {
  const result: Record<QueueBucket, QueueGroup[]> = { running: [], completed: [], paused: [] }
  for (const group of groups) {
    if (group.kind === 'batch') {
      if (group.status === 'active') result.running.push(group)
      else if (group.status === 'completed') result.completed.push(group)
      else result.paused.push(group)
      continue
    }
    if (isJobActive(group.job.status)) result.running.push(group)
    else if (group.job.status === 'completed') result.completed.push(group)
    else result.paused.push(group)
  }
  return result
}

export function paginateItems<T>(items: readonly T[], page: number, pageSize: number) {
  const safeSize = Math.max(1, pageSize)
  const totalPages = Math.max(1, Math.ceil(items.length / safeSize))
  const currentPage = Math.max(1, Math.min(page, totalPages))
  const start = (currentPage - 1) * safeSize
  return {
    items: items.slice(start, start + safeSize),
    currentPage,
    totalPages,
    startIndex: items.length ? start + 1 : 0,
    endIndex: Math.min(items.length, start + safeSize),
    totalItems: items.length,
  }
}


