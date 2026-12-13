import { useEffect, useState } from 'react'
import { AlertCircle, Archive, ChevronDown, ChevronRight, Download, Film, FolderOpen, ListVideo, Play, RefreshCw, X } from 'lucide-react'
import { Button, EmptyState, Message, PageTitle, Panel, PanelTitle } from '../components/Controls'
import { api, formatDuration, getError } from '../services/api'
import { groupQueueItems, isJobActive, statusLabels } from '../services/jobs'
import type { QueueGroup, RenderJob } from '../services/jobs'

export function QueuePage() {
  const [jobs, setJobs] = useState<RenderJob[]>()
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState('')
  const [busy, setBusy] = useState('')
  const [expandedBatches, setExpandedBatches] = useState<Record<string, boolean>>({})
  const [collapsedCards, setCollapsedCards] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let active = true
    let timer: number
    const poll = async () => {
      try {
        const result = await api<RenderJob[]>('/render/jobs')
        if (active) setJobs(result)
      } catch (error) {
        if (active) setError(getError(error))
      } finally {
        if (active) timer = window.setTimeout(() => void poll(), 1400)
      }
    }
    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [])

  async function runJobCommand(job: RenderJob, command: 'cancel' | 'retry' | 'open') {
    setError('')
    setBusy(job.id)
    try {
      const path = '/render/jobs/' + encodeURIComponent(job.id) + '/' + command
      if (command === 'open') await api(path, 'POST')
      else {
        const updated = await api<RenderJob>(path, 'POST')
        setJobs((items) => items?.map((item) => item.id === updated.id ? updated : item))
      }
    } catch (error) {
      setError(getError(error))
    } finally {
      setBusy('')
    }
  }

  async function runBatchCommand(batchId: string, targets: RenderJob[], command: 'cancel' | 'retry') {
    if (!targets.length) return
    setError('')
    setBusy(`batch:${batchId}`)
    try {
      const updatedList = await Promise.all(
        targets.map((job) => api<RenderJob>('/render/jobs/' + encodeURIComponent(job.id) + '/' + command, 'POST')),
      )
      const byId = new Map(updatedList.map((item) => [item.id, item]))
      setJobs((items) => items?.map((item) => byId.get(item.id) ?? item))
    } catch (error) {
      setError(getError(error))
    } finally {
      setBusy('')
    }
  }

  function renderBatch(group: Extract<QueueGroup, { kind: 'batch' }>) {
    const batchBusy = busy === `batch:${group.batchId}`
    const retryable = group.items.filter((item) => item.status === 'failed' || item.status === 'cancelled')
    const activeItems = group.items.filter((item) => isJobActive(item.status))
    const openable = group.items.find((item) => item.status === 'completed' && item.outputPath)
    const expanded = expandedBatches[group.batchId] ?? false
    const cardCollapsed = collapsedCards[group.batchId] ?? false
    const compressing = group.completedCount === group.total && !group.archiveFileName && group.failedCount === 0

    const badgeText = group.archiveFileName
      ? 'Sẵn sàng 1 tệp .zip'
      : group.status === 'active'
        ? `Đang tạo gói (${group.completedCount}/${group.total})`
        : `Tạm dừng (${group.completedCount}/${group.total})`
    const badgeClass = group.archiveFileName
      ? 'job-status completed'
      : group.status === 'active'
        ? 'job-status'
        : 'job-status failed'

    return (
      <Panel key={group.batchId} className="stack batch-panel">
        <PanelTitle
          icon={<Archive />}
          title={`Gói xuất hàng loạt · ${group.total} video (1 tệp .zip)`}
          detail={`${new Date(group.createdAt).toLocaleString('vi-VN')} · Tự động gộp cả ${group.total} video thành 1 tệp nén duy nhất`}
          action={
            <div className="batch-header-actions">
              <span className={badgeClass}>{badgeText}</span>
              <Button
                variant="quiet"
                className="batch-card-toggle"
                aria-expanded={!cardCollapsed}
                onClick={() => setCollapsedCards((prev) => ({ ...prev, [group.batchId]: !cardCollapsed }))}
                title={cardCollapsed ? 'Xổ ra chi tiết gói xuất video' : 'Thu gọn thẻ gói xuất video'}
              >
                {cardCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                {cardCollapsed ? 'Xổ ra' : 'Thu gọn'}
              </Button>
            </div>
          }
        />

        {!cardCollapsed && <>
        <div>
          <div className="progress-text">
            <span>
              {group.archiveFileName
                ? `Đã nén đủ ${group.total}/${group.total} video vào ${group.archiveFileName}`
                : compressing
                  ? 'Đang nén tất cả video thành 1 tệp ZIP tổng...'
                  : `Đã hoàn tất ${group.completedCount}/${group.total} video thành phần · Đợi đủ ${group.total} video để nén .zip`}
            </span>
            <strong>{group.progress}%</strong>
          </div>
          <progress className="job-progress" value={group.progress} max={100} aria-label={`Tiến trình gói ${group.total} video`} />
        </div>

        {group.archiveFileName ? (
          <div className="batch-zip-banner is-ready">
            <div className="batch-zip-info">
              <strong>{group.archiveFileName}</strong>
              <small className="muted">Gói hoàn chỉnh gồm toàn bộ {group.total} video (.mp4) — bấm 1 lần để tải nguyên tệp về máy.</small>
              {group.archivePath && <p className="path">{group.archivePath}</p>}
            </div>
            <div className="button-row">
              {openable && (
                <Button busy={busy === openable.id} onClick={() => void runJobCommand(openable, 'open')}>
                  <FolderOpen size={15} /> Mở thư mục
                </Button>
              )}
              <a
                href={'/api/render/batches/' + encodeURIComponent(group.batchId) + '/zip?download=1'}
                className="button button-primary"
              >
                <Download size={15} /> Tải nguyên tệp ZIP ({group.total} video)
              </a>
            </div>
          </div>
        ) : retryable.length > 0 && activeItems.length === 0 ? (
          <div className="batch-zip-banner is-blocked">
            <div className="batch-zip-info">
              <strong>Chưa thể nén tệp ZIP tổng</strong>
              <small className="muted">Cần đủ {group.total} video hoàn thành để tạo 1 tệp .zip. Hiện có {retryable.length} video bị dừng hoặc lỗi.</small>
            </div>
            <div className="button-row">
              {openable && (
                <Button busy={busy === openable.id} onClick={() => void runJobCommand(openable, 'open')}>
                  <FolderOpen size={15} /> Mở thư mục
                </Button>
              )}
              <Button variant="primary" busy={batchBusy} onClick={() => void runBatchCommand(group.batchId, retryable, 'retry')}>
                <RefreshCw size={15} /> Thử lại {retryable.length} video chưa xong
              </Button>
            </div>
          </div>
        ) : (
          <div className="batch-zip-banner is-pending">
            <div className="batch-zip-info">
              <strong>{compressing ? 'Đang tạo tệp ZIP tổng...' : `Tệp ZIP tổng (${group.total} video) đang chờ gộp tự động`}</strong>
              <small className="muted">Không cần tải từng video lẻ — tệp .zip gộp sẵn cả {group.total} video sẽ mở khóa ngay tại đây khi tiến trình đạt 100%.</small>
            </div>
            <div className="button-row">
              {openable && (
                <Button busy={busy === openable.id} onClick={() => void runJobCommand(openable, 'open')}>
                  <FolderOpen size={15} /> Mở thư mục
                </Button>
              )}
              {activeItems.length > 0 && (
                <Button variant="danger" busy={batchBusy} onClick={() => void runBatchCommand(group.batchId, activeItems, 'cancel')}>
                  <X size={15} /> Hủy cả gói
                </Button>
              )}
            </div>
          </div>
        )}

        <div className="batch-members-box">
          <button
            type="button"
            className="batch-members-toggle"
            aria-expanded={expanded}
            onClick={() => setExpandedBatches((prev) => ({ ...prev, [group.batchId]: !expanded }))}
          >
            <span className="icon-heading">
              {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <strong>Video thành phần trong gói ({group.completedCount}/{group.total} hoàn tất)</strong>
            </span>
            <span className="batch-toggle-pill">{expanded ? 'Thu gọn' : `Xổ ra (${group.total})`}</span>
          </button>

          {expanded && (
            <div className="batch-members-list">
              {group.items.map((item) => {
                const active = isJobActive(item.status)
                const videoUrl = '/api/render/jobs/' + encodeURIComponent(item.id) + '/video'
                return (
                  <div key={item.id} className="batch-member-row">
                    <div className="batch-member-head">
                      <div className="batch-member-title">
                        <span className="batch-index-tag">Video {item.videoIndex + 1}</span>
                        <strong>{item.fileName ?? `Đang chuẩn bị Video ${item.videoIndex + 1}`}</strong>
                        {item.media && (
                          <span className="muted">
                            · {formatDuration(item.media.duration)} · {item.media.hasAudio ? 'Có âm thanh' : 'Im lặng'}
                          </span>
                        )}
                      </div>
                      <span className={'job-status ' + item.status}>{statusLabels[item.status]}</span>
                    </div>

                    <div className="progress-text" style={{ marginBottom: 4 }}>
                      <span>{item.message}</span>
                      <strong>{Math.round(item.progress)}%</strong>
                    </div>
                    <progress className="job-progress" value={item.progress} max={100} aria-label={'Tiến trình video ' + (item.videoIndex + 1)} />
                    <Message>{item.error}</Message>

                    <div className="button-row">
                      {active && (
                        <Button variant="quiet" busy={busy === item.id} onClick={() => void runJobCommand(item, 'cancel')}>
                          <X size={14} /> Hủy
                        </Button>
                      )}
                      {['failed', 'cancelled'].includes(item.status) && (
                        <Button variant="secondary" busy={busy === item.id} onClick={() => void runJobCommand(item, 'retry')}>
                          <RefreshCw size={14} /> Thử lại
                        </Button>
                      )}
                      {item.status === 'completed' && (
                        <>
                          <Button variant="quiet" onClick={() => setPlaying(playing === item.id ? '' : item.id)}>
                            <Play size={14} /> {playing === item.id ? 'Ẩn xem thử' : 'Xem thử'}
                          </Button>
                          <a href={videoUrl + '?download=1'} className="button button-quiet">
                            <Download size={14} /> Tải lẻ MP4
                          </a>
                        </>
                      )}
                    </div>
                    {playing === item.id && item.status === 'completed' && (
                      <video className="job-video" src={videoUrl} controls preload="metadata" />
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
        </>}
      </Panel>
    )
  }

  function renderSingle(job: RenderJob) {
    const active = isJobActive(job.status)
    const videoUrl = '/api/render/jobs/' + encodeURIComponent(job.id) + '/video'
    return (
      <Panel key={job.id} className="stack">
        <PanelTitle
          icon={job.status === 'failed' ? <AlertCircle /> : <Film />}
          title={job.fileName ?? 'Video ' + (job.videoIndex + 1)}
          detail={new Date(job.createdAt).toLocaleString('vi-VN')}
          action={<span className={'job-status ' + job.status}>{statusLabels[job.status]}</span>}
        />
        <div>
          <div className="progress-text"><span>{job.message}</span><strong>{Math.round(job.progress)}%</strong></div>
          <progress className="job-progress" value={job.progress} max={100} aria-label={'Tiến trình video ' + (job.videoIndex + 1)} />
        </div>
        <Message>{job.error}</Message>
        {job.media && <p className="muted">{job.media.width} × {job.media.height} · {job.media.fps} FPS · {formatDuration(job.media.duration)} · {job.media.hasAudio ? 'Có âm thanh' : 'Video im lặng'}</p>}
        {job.outputPath && <p className="path">{job.outputPath}</p>}
        <div className="button-row">
          {active && <Button variant="danger" busy={busy === job.id} onClick={() => void runJobCommand(job, 'cancel')}><X size={15} /> Hủy</Button>}
          {['failed', 'cancelled'].includes(job.status) && <Button busy={busy === job.id} onClick={() => void runJobCommand(job, 'retry')}><RefreshCw size={15} /> Thử lại</Button>}
          {job.status === 'completed' && <>
            <Button onClick={() => setPlaying(playing === job.id ? '' : job.id)}><Play size={15} /> {playing === job.id ? 'Ẩn video' : 'Phát video'}</Button>
            <Button busy={busy === job.id} onClick={() => void runJobCommand(job, 'open')}><FolderOpen size={15} /> Mở thư mục</Button>
            <a href={videoUrl + '?download=1'} className="button button-primary"><Download size={15} /> Tải MP4</a>
          </>}
        </div>
        {playing === job.id && job.status === 'completed' && <video className="job-video" src={videoUrl} controls preload="metadata" />}
      </Panel>
    )
  }

  const groups = jobs ? groupQueueItems(jobs) : undefined

  return <>
    <PageTitle title="Render Queue" detail="Theo dõi tiến trình kết xuất và tải gói ZIP tổng hoặc từng video đã hoàn thành." />
    <div className="stack">
      <Message>{error}</Message>
      {!groups?.length && <Panel>
        <EmptyState icon={<ListVideo size={20} />} title={jobs ? 'Chưa có video trong hàng đợi' : 'Đang tải hàng đợi'} detail={jobs ? 'Video được tạo trong AI Studio sẽ xuất hiện tại đây.' : undefined} />
      </Panel>}
      {groups?.map((group) => group.kind === 'batch' ? renderBatch(group) : renderSingle(group.job))}
    </div>
  </>
}
