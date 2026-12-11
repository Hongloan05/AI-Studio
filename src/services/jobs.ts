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

