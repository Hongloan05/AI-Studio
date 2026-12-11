import { Fragment, useEffect, useState } from 'react'
import { AlertCircle, Archive, Download, Film, FolderOpen, ListVideo, Play, RefreshCw, X } from 'lucide-react'
import { Button, EmptyState, Message, PageTitle, Panel, PanelTitle } from '../components/Controls'
import { api, formatDuration, getError } from '../services/api'
import type { RenderJob } from '../services/jobs'
import { statusLabels } from '../services/jobs'

export function QueuePage() {
  const [jobs, setJobs] = useState<RenderJob[]>()
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState('')
  const [busy, setBusy] = useState('')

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

  async function action(job: RenderJob, command: 'cancel' | 'retry' | 'open') {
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

  return <>
    <PageTitle title="Render Queue" detail="Theo dõi tiến trình kết xuất và mở video đã hoàn thành." />
    <div className="stack">
      <Message>{error}</Message>
      {!jobs?.length && <Panel>
        <EmptyState icon={<ListVideo size={20} />} title={jobs ? 'Chưa có video trong hàng đợi' : 'Đang tải hàng đợi'} detail={jobs ? 'Video được tạo trong AI Studio sẽ xuất hiện tại đây.' : undefined} />
      </Panel>}
      {(() => {
        const seenBatches = new Set<string>()
        return jobs?.map((job) => {
          const active = ['pending', 'preparing', 'generating-audio', 'rendering'].includes(job.status)
          const videoUrl = '/api/render/jobs/' + encodeURIComponent(job.id) + '/video'
          const showBatchArchive = Boolean(job.batchId && job.archiveFileName && !seenBatches.has(job.batchId))
          if (showBatchArchive && job.batchId) seenBatches.add(job.batchId)
          return <Fragment key={job.id}>
            {showBatchArchive && job.batchId && <Panel className="stack">
              <PanelTitle icon={<Archive />} title={'Tệp ZIP tổng · ' + (job.batchTotal ?? 2) + ' video'}
                detail={job.archiveFileName} action={<span className="job-status completed">Hoàn thành</span>} />
              {job.archivePath && <p className="path">{job.archivePath}</p>}
              <div className="button-row">
                <Button busy={busy === job.id} onClick={() => void action(job, 'open')}><FolderOpen size={15} /> Mở thư mục</Button>
                <a href={'/api/render/batches/' + encodeURIComponent(job.batchId) + '/zip?download=1'} className="button button-primary"><Download size={15} /> Tải tệp ZIP tổng ({job.batchTotal ?? 2} video)</a>
              </div>
            </Panel>}
            <Panel className="stack">
              <PanelTitle icon={job.status === 'failed' ? <AlertCircle /> : <Film />} title={job.fileName ?? 'Video ' + (job.videoIndex + 1)}
                detail={new Date(job.createdAt).toLocaleString('vi-VN')} action={<span className={'job-status ' + job.status}>{statusLabels[job.status]}</span>} />
              <div>
                <div className="progress-text"><span>{job.message}</span><strong>{Math.round(job.progress)}%</strong></div>
                <progress className="job-progress" value={job.progress} max={100} aria-label={'Tiến trình video ' + (job.videoIndex + 1)} />
              </div>
              <Message>{job.error}</Message>
              {job.media && <p className="muted">{job.media.width} × {job.media.height} · {job.media.fps} FPS · {formatDuration(job.media.duration)} · {job.media.hasAudio ? 'Có âm thanh' : 'Video im lặng'}</p>}
              {job.outputPath && <p className="path">{job.outputPath}</p>}
              <div className="button-row">
                {active && <Button variant="danger" busy={busy === job.id} onClick={() => void action(job, 'cancel')}><X size={15} /> Hủy</Button>}
                {['failed', 'cancelled'].includes(job.status) && <Button busy={busy === job.id} onClick={() => void action(job, 'retry')}><RefreshCw size={15} /> Thử lại</Button>}
                {job.status === 'completed' && <>
                  <Button onClick={() => setPlaying(playing === job.id ? '' : job.id)}><Play size={15} /> {playing === job.id ? 'Ẩn video' : 'Phát video'}</Button>
                  <Button busy={busy === job.id} onClick={() => void action(job, 'open')}><FolderOpen size={15} /> Mở thư mục</Button>
                  <a href={videoUrl + '?download=1'} className="button button-primary"><Download size={15} /> Tải MP4</a>
                </>}
              </div>
              {playing === job.id && job.status === 'completed' && <video className="job-video" src={videoUrl} controls preload="metadata" />}
            </Panel>
          </Fragment>
        })
      })()}
    </div>
  </>
}

