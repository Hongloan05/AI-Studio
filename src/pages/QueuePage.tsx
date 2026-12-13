import { Fragment, useEffect, useState } from 'react'
import { Archive, ChevronDown, ChevronLeft, ChevronRight, Download, Film, FolderOpen, ListVideo, Play, RefreshCw, X } from 'lucide-react'
import { Button, EmptyState, Message, PageTitle, Panel } from '../components/Controls'
import { api, formatDuration, getError } from '../services/api'
import { groupQueueItems, isJobActive, paginateItems, partitionQueueGroups, statusLabels } from '../services/jobs'
import type { QueueBucket, QueueGroup, RenderJob } from '../services/jobs'

const PAGE_SIZE = 5

const boardMeta: Array<{
  id: QueueBucket
  title: string
  detail: string
  empty: string
}> = [
  {
    id: 'running',
    title: 'Đang xuất',
    detail: 'Các video và gói .zip đang chờ xử lý hoặc đang kết xuất.',
    empty: 'Không có video nào đang xuất.',
  },
  {
    id: 'completed',
    title: 'Đã hoàn thành',
    detail: 'Tệp .zip tổng và video .mp4 đơn lẻ đã sẵn sàng tải xuống.',
    empty: 'Chưa có video hoặc gói nào hoàn thành.',
  },
  {
    id: 'paused',
    title: 'Đang tạm dừng',
    detail: 'Các mục đã hủy hoặc bị dừng giữa chừng — có thể bấm thử lại.',
    empty: 'Không có mục nào đang tạm dừng.',
  },
]

export function QueuePage() {
  const [jobs, setJobs] = useState<RenderJob[]>()
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState('')
  const [busy, setBusy] = useState('')
  const [expandedBatches, setExpandedBatches] = useState<Record<string, boolean>>({})
  const [collapsedBoards, setCollapsedBoards] = useState<Record<QueueBucket, boolean>>({
    running: false,
    completed: false,
    paused: false,
  })
  const [pages, setPages] = useState<Record<QueueBucket, number>>({ running: 1, completed: 1, paused: 1 })
  const [activeFilter, setActiveFilter] = useState<'all' | QueueBucket>('all')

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

  function renderBatchRow(group: Extract<QueueGroup, { kind: 'batch' }>) {
    const batchBusy = busy === `batch:${group.batchId}`
    const retryable = group.items.filter((item) => item.status === 'failed' || item.status === 'cancelled')
    const activeItems = group.items.filter((item) => isJobActive(item.status))
    const openable = group.items.find((item) => item.status === 'completed' && item.outputPath)
    const expanded = expandedBatches[group.batchId] ?? false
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

    const statusSummary = group.archiveFileName
      ? `Đã nén đủ ${group.total} video thành 1 tệp .zip`
      : compressing
        ? 'Đang nén tệp ZIP tổng...'
        : retryable.length > 0 && activeItems.length === 0
          ? `Có ${retryable.length} video bị dừng hoặc lỗi`
          : `Đợi đủ ${group.total} video để gộp thành .zip`

    return (
      <Fragment key={group.batchId}>
        <tr>
          <td className="queue-col-name">
            <div className="queue-cell-stack">
              <span className="queue-item-title">
                <Archive size={16} />
                <strong>{group.archiveFileName ?? `Gói xuất hàng loạt · ${group.total} video (.zip)`}</strong>
              </span>
              <small className="muted">
                {new Date(group.createdAt).toLocaleString('vi-VN')} · Gói {group.total} video ({group.completedCount}/{group.total} xong)
              </small>
              {group.archivePath && <small className="path">{group.archivePath}</small>}
              <div>
                <button
                  type="button"
                  className="queue-expand-chip"
                  aria-expanded={expanded}
                  onClick={() => setExpandedBatches((prev) => ({ ...prev, [group.batchId]: !expanded }))}
                >
                  {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  {expanded ? 'Thu gọn chi tiết' : `Xổ ra (${group.total} video)`}
                </button>
              </div>
            </div>
          </td>
          <td className="queue-col-status">
            <div className="queue-cell-stack">
              <div className="queue-status-line">
                <span className={badgeClass}>{badgeText}</span>
                <strong>{group.progress}%</strong>
              </div>
              <progress className="job-progress" value={group.progress} max={100} aria-label={`Tiến trình gói ${group.total} video`} />
              <small className="muted">{statusSummary}</small>
            </div>
          </td>
          <td className="queue-col-actions">
            <div className="button-row">
              {openable && (
                <Button variant="quiet" busy={busy === openable.id} onClick={() => void runJobCommand(openable, 'open')} title="Mở thư mục chứa file">
                  <FolderOpen size={14} /> Mở thư mục
                </Button>
              )}
              {group.archiveFileName ? (
                <a
                  href={'/api/render/batches/' + encodeURIComponent(group.batchId) + '/zip?download=1'}
                  className="button button-primary"
                >
                  <Download size={14} /> Tải tệp ZIP ({group.total})
                </a>
              ) : retryable.length > 0 && activeItems.length === 0 ? (
                <Button variant="primary" busy={batchBusy} onClick={() => void runBatchCommand(group.batchId, retryable, 'retry')}>
                  <RefreshCw size={14} /> Thử lại ({retryable.length})
                </Button>
              ) : activeItems.length > 0 ? (
                <Button variant="danger" busy={batchBusy} onClick={() => void runBatchCommand(group.batchId, activeItems, 'cancel')}>
                  <X size={14} /> Hủy gói
                </Button>
              ) : null}
            </div>
          </td>
        </tr>
        {expanded && (
          <tr className="queue-expand-row">
            <td colSpan={3}>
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
                      <div className="progress-text" style={{ marginBottom: 2 }}>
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
            </td>
          </tr>
        )}
      </Fragment>
    )
  }

  function renderSingleRow(job: RenderJob) {
    const active = isJobActive(job.status)
    const videoUrl = '/api/render/jobs/' + encodeURIComponent(job.id) + '/video'
    return (
      <Fragment key={job.id}>
        <tr>
          <td className="queue-col-name">
            <div className="queue-cell-stack">
              <span className="queue-item-title">
                <Film size={16} />
                <strong>{job.fileName ?? 'Video ' + (job.videoIndex + 1)}</strong>
              </span>
              <small className="muted">
                {new Date(job.createdAt).toLocaleString('vi-VN')}
                {job.media && <> · {formatDuration(job.media.duration)} · {job.media.hasAudio ? 'Có âm thanh' : 'Im lặng'}</>}
              </small>
              {job.outputPath && <small className="path">{job.outputPath}</small>}
              <Message>{job.error}</Message>
            </div>
          </td>
          <td className="queue-col-status">
            <div className="queue-cell-stack">
              <div className="queue-status-line">
                <span className={'job-status ' + job.status}>{statusLabels[job.status]}</span>
                <strong>{Math.round(job.progress)}%</strong>
              </div>
              <progress className="job-progress" value={job.progress} max={100} aria-label={'Tiến trình video ' + (job.videoIndex + 1)} />
              <small className="muted">{job.message}</small>
            </div>
          </td>
          <td className="queue-col-actions">
            <div className="button-row">
              {active && (
                <Button variant="danger" busy={busy === job.id} onClick={() => void runJobCommand(job, 'cancel')}>
                  <X size={14} /> Hủy
                </Button>
              )}
              {['failed', 'cancelled'].includes(job.status) && (
                <Button variant="secondary" busy={busy === job.id} onClick={() => void runJobCommand(job, 'retry')}>
                  <RefreshCw size={14} /> Thử lại
                </Button>
              )}
              {job.status === 'completed' && (
                <>
                  <Button variant="quiet" onClick={() => setPlaying(playing === job.id ? '' : job.id)}>
                    <Play size={14} /> {playing === job.id ? 'Ẩn' : 'Phát'}
                  </Button>
                  <Button variant="quiet" busy={busy === job.id} onClick={() => void runJobCommand(job, 'open')} title="Mở thư mục">
                    <FolderOpen size={14} /> Mở
                  </Button>
                  <a href={videoUrl + '?download=1'} className="button button-primary">
                    <Download size={14} /> Tải MP4
                  </a>
                </>
              )}
            </div>
          </td>
        </tr>
        {playing === job.id && job.status === 'completed' && (
          <tr className="queue-expand-row">
            <td colSpan={3}>
              <video className="job-video" src={videoUrl} controls preload="metadata" />
            </td>
          </tr>
        )}
      </Fragment>
    )
  }

  function renderBoard(meta: typeof boardMeta[number], items: QueueGroup[]) {
    const collapsed = collapsedBoards[meta.id]
    const paged = paginateItems(items, pages[meta.id], PAGE_SIZE)
    const setPage = (nextPage: number) => {
      setPages((prev) => ({ ...prev, [meta.id]: nextPage }))
    }

    return (
      <Panel key={meta.id} className="queue-board stack">
        <div className="queue-board-head">
          <div className="queue-board-label">
            <span className={`queue-dot is-${meta.id}`} aria-hidden="true" />
            <div>
              <div className="queue-board-title-row">
                <h2>{meta.title}</h2>
                <span className="queue-count-pill">{items.length}</span>
              </div>
              <p className="muted">{meta.detail}</p>
            </div>
          </div>
          <Button
            variant="quiet"
            className="batch-card-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsedBoards((prev) => ({ ...prev, [meta.id]: !collapsed }))}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            {collapsed ? 'Xổ ra' : 'Thu gọn'}
          </Button>
        </div>

        {!collapsed && (
          <>
            {!items.length ? (
              <p className="queue-empty muted">{meta.empty}</p>
            ) : (
              <>
                <div className="table-wrap queue-table-wrap">
                  <table className="data-table queue-table">
                    <thead>
                      <tr>
                        <th>Tệp / Gói xuất</th>
                        <th>Trạng thái & Tiến độ</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paged.items.map((group) => (group.kind === 'batch' ? renderBatchRow(group) : renderSingleRow(group.job)))}
                    </tbody>
                  </table>
                </div>

                <div className="queue-pagination">
                  <small className="muted">
                    Hiển thị {paged.startIndex}–{paged.endIndex} / {paged.totalItems} mục
                  </small>
                  {paged.totalPages > 1 && (
                    <div className="queue-page-buttons" role="navigation" aria-label={`Phân trang bảng ${meta.title}`}>
                      <Button
                        variant="quiet"
                        className="queue-page-btn"
                        disabled={paged.currentPage <= 1}
                        onClick={() => setPage(paged.currentPage - 1)}
                      >
                        <ChevronLeft size={14} /> Trước
                      </Button>
                      {Array.from({ length: paged.totalPages }, (_, idx) => idx + 1).map((pageNumber) => (
                        <Button
                          key={pageNumber}
                          variant={pageNumber === paged.currentPage ? 'primary' : 'quiet'}
                          className="queue-page-btn"
                          aria-current={pageNumber === paged.currentPage ? 'page' : undefined}
                          onClick={() => setPage(pageNumber)}
                        >
                          {pageNumber}
                        </Button>
                      ))}
                      <Button
                        variant="quiet"
                        className="queue-page-btn"
                        disabled={paged.currentPage >= paged.totalPages}
                        onClick={() => setPage(paged.currentPage + 1)}
                      >
                        Sau <ChevronRight size={14} />
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </Panel>
    )
  }

  const groups = jobs ? groupQueueItems(jobs) : undefined
  const buckets = groups ? partitionQueueGroups(groups) : undefined
  const visibleBoards = activeFilter === 'all' ? boardMeta : boardMeta.filter((board) => board.id === activeFilter)

  return <>
    <PageTitle title="Render Queue" detail="Theo dõi tiến trình kết xuất và tải gói ZIP tổng hoặc từng video đã hoàn thành." />
    <div className="stack">
      <Message>{error}</Message>
      {!groups?.length && <Panel>
        <EmptyState icon={<ListVideo size={20} />} title={jobs ? 'Chưa có video trong hàng đợi' : 'Đang tải hàng đợi'} detail={jobs ? 'Video được tạo trong AI Studio sẽ xuất hiện tại đây.' : undefined} />
      </Panel>}
      {buckets && groups && groups.length > 0 && (
        <>
          <div className="queue-filter-bar" role="tablist" aria-label="Lọc bảng trạng thái">
            <Button
              variant={activeFilter === 'all' ? 'primary' : 'quiet'}
              onClick={() => setActiveFilter('all')}
            >
              Tất cả 3 bảng ({groups.length})
            </Button>
            {boardMeta.map((board) => (
              <Button
                key={board.id}
                variant={activeFilter === board.id ? 'primary' : 'quiet'}
                onClick={() => setActiveFilter(board.id)}
              >
                <span className={`queue-dot is-${board.id}`} aria-hidden="true" />
                {board.title} ({buckets[board.id].length})
              </Button>
            ))}
          </div>
          {visibleBoards.map((board) => renderBoard(board, buckets[board.id]))}
        </>
      )}
    </div>
  </>
}
