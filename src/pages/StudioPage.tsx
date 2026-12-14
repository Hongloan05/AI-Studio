import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowRight, Clapperboard, Download, Film, ScanLine, Sparkles, WandSparkles, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Analysis, QuizQuestion, VideoProps } from '../../shared/contracts'
import { Button, Field, Message, NumberField, PageTitle, Panel, PanelTitle, Toggle } from '../components/Controls'
import { PreviewPlayer } from '../components/PreviewPlayer'
import { PreviewPoster } from '../components/PreviewPoster'
import { ApiError, formatDuration, getError } from '../services/api'
import type { RenderJob } from '../services/jobs'
import { statusLabels } from '../services/jobs'
import { fetchRenderJob, getBatchZipUrl } from '../services/queue-api'
import { analyzeStudioPrompt, enqueueStudioRender, prepareStudioVideos } from '../services/studio-api'

const examples = [
  { label: '5 câu · Giữ nguyên từ trùng', prompt: 'Tạo video mỗi câu 10s từ 森, 島, 自然, ,暑い, 暑い' },
  { label: '3 câu · 12 giây mỗi câu', prompt: 'Tạo video từ 森, 島, 自然, mỗi câu 12s' },
  { label: '2 video · 2 câu mỗi video', prompt: 'Tạo 2 video từ 森, 島, 自然, 暑い, mỗi video 2 câu, mỗi câu 10s' },
]

export function StudioPage() {
  const [prompt, setPrompt] = useState('')
  const [analysis, setAnalysis] = useState<Analysis>()
  const [preview, setPreview] = useState<VideoProps[]>([])
  const [previewIndex, setPreviewIndex] = useState(0)
  const [jobIds, setJobIds] = useState<string[]>([])
  const [jobs, setJobs] = useState<RenderJob[]>([])
  const [busy, setBusy] = useState<'analyze' | 'preview' | 'render'>()
  const [error, setError] = useState('')
  const [errorCode, setErrorCode] = useState('')
  const [message, setMessage] = useState('')
  const [warning, setWarning] = useState('')

  useEffect(() => {
    if (!jobIds.length) return
    let active = true
    const check = async () => {
      try {
        const updates = await Promise.all(jobIds.map((id) => fetchRenderJob(id)))
        if (active) setJobs(updates)
        if (updates.every((job) => ['completed', 'failed', 'cancelled'].includes(job.status))) window.clearInterval(timer)
      } catch (error) {
        if (active) {
          setError(getError(error))
          setErrorCode(error instanceof ApiError ? error.code : '')
        }
      }
    }
    const timer = window.setInterval(() => void check(), 1500)
    void check()
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [jobIds])

  function changePrompt(next: string) {
    setPrompt(next)
    setAnalysis(undefined)
    setPreview([])
    setError('')
    setErrorCode('')
    setWarning('')
    setMessage('')
  }

  function editAnalysis(next: Analysis) {
    setAnalysis(next)
    setPreview([])
    setError('')
    setErrorCode('')
    setWarning('')
  }

  async function run(action: NonNullable<typeof busy>) {
    setBusy(action)
    setError('')
    setErrorCode('')
    setMessage('')
    setWarning('')
    try {
      const result = action === 'analyze' || !analysis
        ? await analyzeStudioPrompt(prompt)
        : analysis
      setAnalysis(result)
      if (action === 'analyze') {
        setPreview([])
        return
      }
      if (result.questions.some((question) => question.needsReview)) {
        setWarning('Xác nhận cách đọc được đánh dấu trong danh sách câu hỏi trước khi tiếp tục.')
        return
      }
      const confirmedResult = {
        ...result,
        questions: result.questions.map((question) => {
          const reading = question.options[question.correctIndex]
          const previousReadings = [question.word.reading, ...(question.word.alternateReadings ?? [])]
          return {
            ...question,
            word: {
              ...question.word,
              reading,
              alternateReadings: [...new Set(previousReadings.filter((value) => value !== reading))],
            },
          }
        }),
      }
      if (action === 'preview') {
        const videos = await prepareStudioVideos(confirmedResult)
        setPreviewIndex(0)
        setPreview(videos)
      } else {
        const submitted = await enqueueStudioRender(confirmedResult)
        setJobs(submitted)
        setJobIds(submitted.map((job) => job.id))
        setMessage('Đã thêm ' + submitted.length + ' video vào Render Queue.')
      }
    } catch (error) {
      setError(getError(error))
      setErrorCode(error instanceof ApiError ? error.code : '')
    } finally {
      setBusy(undefined)
    }
  }

  const current = preview[previewIndex]
  const config = analysis?.config
  const batchZipJob = jobs.length > 1 ? jobs.find((job) => job.batchId && job.archiveFileName) : undefined
  const batchActive = jobs.length > 1 && !batchZipJob && jobs.some((job) => ['pending', 'preparing', 'generating-audio', 'rendering'].includes(job.status))
  return <>
    <PageTitle title="AI Studio" detail="Tạo video trắc nghiệm Kanji từ một prompt." action={<Link className="button button-quiet" to="/queue"><Film size={16} /> Render Queue <ArrowRight size={15} /></Link>} />
    <div className="studio-grid">
      <div className="stack">
        <Panel>
          <PanelTitle icon={<Sparkles />} title="Mô tả video" detail="Nhập danh sách từ và yêu cầu bằng tiếng Việt hoặc tiếng Anh." />
          <form onSubmit={(event) => { event.preventDefault(); void run('render') }}>
            <textarea aria-label="Prompt tạo video" className="prompt" value={prompt} maxLength={12000} spellCheck={false}
              onChange={(event) => changePrompt(event.target.value)} disabled={!!busy}
              placeholder="Tạo video mỗi câu 10s từ 森, 島, 自然…" />
            <div className="composer-footer">
              <div className="button-row" style={{ alignItems: 'center' }}>
                <small>{prompt.length} / 12000</small>
                {!!prompt && (
                  <Button variant="quiet" disabled={!!busy} onClick={() => changePrompt('')} title="Xóa toàn bộ nội dung đang nhập">
                    <X size={14} /> Xóa
                  </Button>
                )}
              </div>
              <div className="button-row">
                <Button onClick={() => void run('analyze')} busy={busy === 'analyze'} disabled={!!busy || !prompt.trim()}><ScanLine size={16} /> Analyze Prompt</Button>
                <Button type="submit" variant="primary" busy={busy === 'render'} disabled={!!busy || !prompt.trim()}><Sparkles size={16} /> Generate Video</Button>
              </div>
            </div>
          </form>
        </Panel>
        <Message>{error && <>{error}{errorCode === 'MISSING_API_KEY' && <> <Link to="/settings">Mở Settings</Link>.</>}</>}</Message>
        {busy && <p className="muted" role="status">
          {busy === 'analyze' && 'Đang phân tích prompt và danh sách từ vựng…'}
          {busy === 'preview' && 'Đang chuẩn bị bản xem trước video…'}
          {busy === 'render' && 'Đang phân tích prompt và đẩy video vào Render Queue…'}
        </p>}
        <Message tone="warning">{warning}</Message>
        <Message tone="success">{message && <>{message} <Link to="/queue">Xem hàng đợi</Link>.</>}</Message>
        {!!jobs.length && <Panel className="stack">
          <PanelTitle icon={<Film />} title="Tiến trình xuất video" />
          {batchActive && <p className="muted">Đang xuất {jobs.length} video — sau khi xong tất cả sẽ tự nén thành 1 tệp ZIP tổng.</p>}
          {batchZipJob && <div className="file-actions">
            <div>
              <strong>Tệp ZIP tổng ({jobs.length} video): {batchZipJob.archiveFileName}</strong>
              {batchZipJob.archivePath && <small className="path">{batchZipJob.archivePath}</small>}
            </div>
            <a href={getBatchZipUrl(batchZipJob.batchId!, true)} className="button button-primary"><Download size={15} /> Tải tệp ZIP tổng</a>
          </div>}
          <div className="stack">{jobs.map((job) => <div key={job.id}>
            <div className="file-actions"><strong>{job.fileName || 'Video ' + (job.videoIndex + 1)}</strong><span className={'job-status ' + job.status}>{statusLabels[job.status]}</span></div>
            <progress className="job-progress" aria-label="Tiến trình render" value={job.progress} max={100} />
            <Message>{job.error}</Message>
          </div>)}</div>
        </Panel>}
        {analysis && <AnalysisPanel analysis={analysis} onChange={editAnalysis} onPreview={() => void run('preview')} busy={busy} />}
        <Panel>
          <PanelTitle icon={<WandSparkles />} title="Prompt mẫu" />
          <div className="examples">{examples.map((example) => <button type="button" className="example" key={example.label} onClick={() => changePrompt(example.prompt)} disabled={!!busy} title={example.prompt}>
            <span><Sparkles size={14} />{example.label}</span><ArrowDownLeft size={15} />
          </button>)}</div>
        </Panel>
      </div>
      <Panel className="preview-panel">
        <PanelTitle icon={<Clapperboard />} title="Video preview" action={<span className="preview-tag">{current ? 'Remotion Player' : 'Mẫu bố cục'}</span>} />
        {preview.length > 1 && <Field label="Video"><select value={previewIndex} onChange={(event) => setPreviewIndex(+event.target.value)}>
          {preview.map((_, index) => <option key={index} value={index}>Video {index + 1}</option>)}
        </select></Field>}
        <div className="preview-stage">
          {current ? <PreviewPlayer video={current} /> : <PreviewPoster theme={config?.theme} questionText={config?.questionText} />}
        </div>
        <div className="preview-footer">
          <span>{config?.resolution.width ?? 1080} × {config?.resolution.height ?? 1920} · {config?.fps ?? 30} FPS</span>
          <span>{current ? formatDuration(current.scenes.reduce((frames, scene) => frames + scene.durationFrames, 0) / current.config.fps) : 'MP4 · H.264'}</span>
        </div>
      </Panel>
    </div>
  </>
}

function AnalysisPanel({ analysis, onChange, onPreview, busy }: { analysis: Analysis; onChange: (analysis: Analysis) => void; onPreview: () => void; busy?: string }) {
  const { config, questions } = analysis
  function setConfig(changes: Partial<Analysis['config']>) {
    if (changes.optionsCount === undefined) {
      onChange({ ...analysis, config: { ...config, ...changes } })
      return
    }
    const total = changes.optionsCount
    const resized = questions.map((question) => {
      const options = [...question.options]
      let correctIndex = question.correctIndex
      while (options.length > total) {
        const last = options.length - 1
        const deleted = last === correctIndex ? last - 1 : last
        options.splice(deleted, 1)
        if (deleted < correctIndex) correctIndex -= 1
      }
      while (options.length < total) options.push('')
      return { ...question, options, correctIndex }
    })
    onChange({ ...analysis, config: { ...config, ...changes }, questions: resized })
  }

  function replaceQuestion(index: number, question: QuizQuestion) {
    onChange({ ...analysis, questions: questions.map((item, position) => position === index ? question : item) })
  }

  return <Panel className="stack">
    <PanelTitle icon={<ScanLine />} title="Kết quả phân tích" action={<Button onClick={onPreview} busy={busy === 'preview'} disabled={!!busy}><Film size={16} /> Tạo preview</Button>} />
    <div className="stats">
      <div className="stat"><strong>{config.videoCount}</strong><small>Video MP4</small></div>
      <div className="stat"><strong>{questions.length}</strong><small>Câu hỏi</small></div>
      <div className="stat"><strong>{formatDuration(questions.length * config.secondsPerQuestion)}</strong><small>Tổng thời lượng</small></div>
    </div>
    {!!analysis.warnings.length && <Message tone="warning"><ul className="warnings">{analysis.warnings.map((item, index) => <li key={index}>{item}</li>)}</ul></Message>}
    <fieldset className="plain-fieldset" disabled={!!busy}>
      <details className="config">
        <summary>Cấu hình xuất video</summary>
        <div className="field-grid">
          <NumberField label="Giây mỗi câu" min={3} max={120} step="0.1" value={config.secondsPerQuestion} onChange={(secondsPerQuestion) => setConfig({ secondsPerQuestion })} />
          <NumberField label="Giây đếm ngược" min={1} max={60} step="0.1" value={config.countdownSeconds} onChange={(countdownSeconds) => setConfig({ countdownSeconds })} />
          <Field label="Số đáp án"><select value={config.optionsCount} onChange={(event) => setConfig({ optionsCount: +event.target.value })}>{[2, 3, 4].map((count) => <option key={count}>{count}</option>)}</select></Field>
          <NumberField label="FPS" min={12} max={60} value={config.fps} onChange={(fps) => setConfig({ fps })} />
          <NumberField label="Chiều rộng" min={240} max={2160} step={2} value={config.resolution.width} onChange={(width) => setConfig({ resolution: { ...config.resolution, width } })} />
          <NumberField label="Chiều cao" min={240} max={2160} step={2} value={config.resolution.height} onChange={(height) => setConfig({ resolution: { ...config.resolution, height } })} />
          <Field label="Câu hỏi tiếng Nhật"><input value={config.questionText} maxLength={200} onChange={(event) => setConfig({ questionText: event.target.value })} /></Field>
          <Field label="Tên file"><input value={config.outputFileName} maxLength={100} onChange={(event) => setConfig({ outputFileName: event.target.value })} /></Field>
          <Toggle label="Nét viết KanjiVG" checked={config.strokeAnimation} onChange={(strokeAnimation) => setConfig({ strokeAnimation })} />
          <Toggle label="Bật giọng đọc" checked={config.voiceEnabled} onChange={(voiceEnabled) => setConfig({ voiceEnabled })} />
          <Toggle label="Giọng đọc đáp án" checked={config.answerVoice} onChange={(answerVoice) => setConfig({ answerVoice })} />
        </div>
      </details>
      <div className="questions">
        {questions.map((question, index) => {
          const videoNumber = config.videoCount > 1 ? questionVideoNumber(index, questions.length, config.videoCount, config.videoQuestionCounts) : undefined
          return <article className="question" key={question.id}>
            <header>
              <small>{videoNumber ? `Video ${videoNumber} · ${String(index + 1).padStart(2, '0')}` : String(index + 1).padStart(2, '0')}</small>
              <strong lang="ja">{question.word.kanji}</strong>
              <small>{question.word.meaning}</small>
            </header>
            <div className="question-options">{question.options.map((option, optionIndex) => <div className={'option-edit ' + (optionIndex === question.correctIndex ? 'correct-input' : '')} key={optionIndex}>
              <input type="radio" name={'correct-' + question.id} checked={optionIndex === question.correctIndex}
                aria-label={'Đánh dấu ' + 'ABCD'[optionIndex] + ' là đáp án đúng cho câu ' + (index + 1)}
                onChange={() => replaceQuestion(index, { ...question, correctIndex: optionIndex })} />
              <input type="text" lang="ja" value={option} aria-label={'Đáp án ' + 'ABCD'[optionIndex] + ' câu ' + (index + 1)}
                onChange={(event) => replaceQuestion(index, {
                  ...question, options: question.options.map((text, position) => position === optionIndex ? event.target.value : text),
                })} />
            </div>)}</div>
            {(question.warning || question.needsReview) && <>
              <Message tone="warning">{question.warning || 'Kiểm tra cách đọc rồi chọn đáp án đúng.'}</Message>
              {question.needsReview && <Button onClick={() => replaceQuestion(index, { ...question, needsReview: false, warning: undefined })} disabled={!question.options[question.correctIndex]?.trim()}>Xác nhận {question.options[question.correctIndex]}</Button>}
            </>}
          </article>
        })}
      </div>
    </fieldset>
  </Panel>
}

function questionVideoNumber(index: number, total: number, videoCount: number, counts?: number[]) {
  if (counts?.length === videoCount) {
    let cursor = 0
    for (let videoIndex = 0; videoIndex < counts.length; videoIndex++) {
      cursor += counts[videoIndex]
      if (index < cursor) return videoIndex + 1
    }
  }
  const base = Math.floor(total / videoCount)
  const extra = total % videoCount
  let cursor = 0
  for (let videoIndex = 0; videoIndex < videoCount; videoIndex++) {
    cursor += base + Number(videoIndex < extra)
    if (index < cursor) return videoIndex + 1
  }
  return videoCount
}


