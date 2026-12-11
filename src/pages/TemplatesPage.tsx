import { useEffect, useState } from 'react'
import { AudioLines, Clapperboard, Image, Layers3, Palette, Save, Trash2 } from 'lucide-react'
import { defaultCountdownSound, defaultCorrectSound, defaultTheme } from '../../shared/contracts'
import type { Settings, StrokeCharacter, Template, Theme, VideoProps } from '../../shared/contracts'
import { Button, Field, Message, NumberField, PageTitle, Panel, PanelTitle, Toggle } from '../components/Controls'
import { PreviewPlayer } from '../components/PreviewPlayer'
import { PreviewPoster } from '../components/PreviewPoster'
import { api, getError } from '../services/api'

const presets: Template[] = [
  { id: 'preset:lavender', name: 'Lavender Quiz', theme: defaultTheme },
  { id: 'preset:matcha', name: 'Matcha Garden', theme: { ...defaultTheme, backgroundColor: '#e4f0df', primaryColor: '#305c43', strokeColor: '#304f3d', textColor: '#253b2c' } },
  { id: 'preset:sakura', name: 'Sakura Notes', theme: { ...defaultTheme, backgroundColor: '#fae5ed', primaryColor: '#9e355d', strokeColor: '#6d2746', textColor: '#3f222f' } },
]
const colors = [
  ['backgroundColor', 'Nền'],
  ['primaryColor', 'Màu chính'],
  ['correctColor', 'Đáp án đúng'],
  ['textColor', 'Chữ'],
  ['strokeColor', 'Nét Kanji'],
] as const
const assets = [
  ['backgroundImage', 'Ảnh nền', '.png,.jpg,.jpeg,.webp'],
  ['backgroundMusic', 'Nhạc nền', '.mp3,.wav,.ogg'],
  ['countdownSound', 'Âm đếm ngược', '.mp3,.wav,.ogg'],
  ['correctSound', 'Âm đáp án đúng', '.mp3,.wav,.ogg'],
] as const
const volumes = [
  ['musicVolume', 'Nhạc nền'],
  ['questionVolume', 'Câu hỏi'],
  ['answerVolume', 'Đáp án'],
  ['effectVolume', 'Hiệu ứng'],
] as const

function encodeFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('Không đọc được tệp đã chọn.'))
    reader.readAsDataURL(file)
  })
}

export function TemplatesPage() {
  const [templates, setTemplates] = useState<Template[]>([])
  const [settings, setSettings] = useState<Settings>()
  const [theme, setTheme] = useState<Theme>(defaultTheme)
  const [templateId, setTemplateId] = useState('active')
  const [name, setName] = useState('')
  const [strokeAnimation, setStrokeAnimation] = useState(false)
  const [strokes, setStrokes] = useState<StrokeCharacter[]>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [strokeError, setStrokeError] = useState('')

  useEffect(() => {
    let active = true
    void Promise.all([api<Template[]>('/templates'), api<Settings>('/settings')]).then(([entries, configuration]) => {
      if (!active) return
      setTemplates(entries)
      setSettings(configuration)
      setTheme(configuration.theme)
      setStrokeAnimation(configuration.strokeAnimation)
    }, (error: unknown) => {
      if (active) setError(getError(error))
    })
    void api<StrokeCharacter[]>('/kanji/strokes?word=' + encodeURIComponent('自然')).then((data) => {
      if (active) setStrokes(data)
    }, (error: unknown) => {
      if (active) setStrokeError(getError(error))
    })
    return () => { active = false }
  }, [])

  function update<K extends keyof Theme>(key: K, value: Theme[K]) {
    setTheme((previous) => ({ ...previous, [key]: value }))
    setNotice('')
  }

  async function run(action: string, work: () => Promise<void>) {
    setBusy(action)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (error) {
      setError(getError(error))
    } finally {
      setBusy('')
    }
  }

  function choose(id: string) {
    setTemplateId(id)
    setNotice('')
    if (id === 'active') {
      setName('')
      setTheme(settings?.theme ?? defaultTheme)
      setStrokeAnimation(settings?.strokeAnimation ?? false)
      return
    }
    const item = [...presets, ...templates].find((template) => template.id === id)
    if (item) {
      setName(item.name)
      setTheme(item.theme)
      setStrokeAnimation(item.strokeAnimation ?? settings?.strokeAnimation ?? false)
    }
  }

  const fps = 30
  const questionText = settings?.questionText ?? 'これはなんですか？'
  const optionCount = settings?.optionsCount ?? 3
  const preview: VideoProps = {
    config: {
      videoCount: 1, words: ['自然'], secondsPerQuestion: 10, countdownSeconds: 5,
      optionsCount: optionCount, questionText, strokeAnimation, answerVoice: false, voiceEnabled: false,
      theme, resolution: { width: 1080, height: 1920 }, fps, removeDuplicates: false, outputFileName: 'preview',
    },
    scenes: [{
      durationFrames: 300, countdownStartFrame: 60, revealFrame: 210, strokes: strokes ?? [],
      question: {
        id: 'preview-shizen',
        word: { id: 'preview-shizen', kanji: '自然', reading: 'しぜん', meaning: 'Thiên nhiên', characters: ['自', '然'] },
        options: ['しぜん', 'しま', 'あつい', 'もり'].slice(0, optionCount),
        correctIndex: 0, needsReview: false,
      },
    }],
  }
  const saved = templates.some((item) => item.id === templateId)
  return <>
    <PageTitle title="Templates" detail="Tùy chỉnh diện mạo, nét viết và âm thanh của video quiz." />
    <div className="studio-grid">
      <div className="stack">
        <Message>{error}</Message>
        <Message tone="success">{notice}</Message>
        <Panel>
          <PanelTitle icon={<Layers3 />} title="Chọn mẫu" />
          <div className="stack">
            <div className="field-grid">
              <Field label="Template"><select value={templateId} onChange={(event) => choose(event.target.value)} disabled={!!busy}>
                <option value="active">Cấu hình đang dùng</option>
                {[...presets, ...templates].map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
              </select></Field>
              <Field label="Tên mẫu"><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Mẫu của tôi" /></Field>
            </div>
            <div className="button-row">
              <Button variant="primary" busy={busy === 'apply'} disabled={!!busy} onClick={() => void run('apply', async () => {
                setSettings(await api<Settings>('/settings', 'POST', { theme, strokeAnimation }))
                setNotice('Đã áp dụng cho video mới trong AI Studio.')
              })}>Dùng cho video mới</Button>
              <Button busy={busy === 'save'} disabled={!!busy || !name.trim()} onClick={() => void run('save', async () => {
                const id = saved ? templateId : window.crypto.randomUUID()
                setTemplates(await api<Template[]>('/templates', 'POST', { id, name: name.trim(), theme, strokeAnimation }))
                setTemplateId(id)
                setNotice('Đã lưu template ' + name.trim() + '.')
              })}><Save size={15} /> Lưu mẫu</Button>
              {saved && <Button variant="danger" busy={busy === 'delete'} disabled={!!busy} onClick={() => {
                if (!window.confirm('Xóa template đã lưu này?')) return
                void run('delete', async () => {
                  setTemplates(await api<Template[]>('/templates/' + encodeURIComponent(templateId), 'DELETE'))
                  choose('active')
                  setNotice('Đã xóa template.')
                })
              }}><Trash2 size={15} /> Xóa</Button>}
            </div>
          </div>
        </Panel>
        <Panel>
          <PanelTitle icon={<Palette />} title="Màu sắc và bố cục" />
          <div className="field-grid">
            {colors.map(([key, label]) => <Field key={key} label={label}><input type="color" value={theme[key]} onChange={(event) => update(key, event.target.value)} /></Field>)}
            <NumberField label="Độ rộng nét" min={1} max={12} step="0.5" value={theme.strokeWidth} onChange={(value) => update('strokeWidth', value)} />
            <NumberField label="Cỡ chữ (%)" min={50} max={180} value={theme.fontSize} onChange={(value) => update('fontSize', value)} />
            <Field label="Font chữ"><input list="template-fonts" value={theme.fontFamily} onChange={(event) => update('fontFamily', event.target.value)} maxLength={100} />
              <datalist id="template-fonts"><option>Noto Sans JP</option><option>Yu Gothic</option><option>Meiryo</option></datalist>
            </Field>
            <Field label="Bố cục"><select value={theme.layout} onChange={(event) => update('layout', event.target.value as Theme['layout'])}>
              <option value="classic">Cổ điển</option><option value="compact">Gọn giữa khung hình</option>
            </select></Field>
            <Field label="Kiểu đếm ngược"><select value={theme.countdownStyle} onChange={(event) => update('countdownStyle', event.target.value as Theme['countdownStyle'])}>
              <option value="both">Vòng và thanh</option><option value="ring">Vòng</option><option value="bar">Thanh</option>
            </select></Field>
            <Field label="Watermark"><input value={theme.watermark} onChange={(event) => update('watermark', event.target.value)} maxLength={120} /></Field>
            <Toggle label="Hiện nghĩa tiếng Việt" checked={theme.showMeaning} onChange={(value) => update('showMeaning', value)} />
            <Toggle label="Animation nét viết" checked={strokeAnimation} onChange={setStrokeAnimation} />
          </div>
        </Panel>
        <Panel>
          <PanelTitle icon={<Image />} title="Ảnh nền và âm thanh" />
          {assets.map(([key, label, accept]) => {
            const defaultAsset = key === 'countdownSound' ? defaultCountdownSound : key === 'correctSound' ? defaultCorrectSound : ''
            const status = theme[key] ? (theme[key] === defaultAsset ? 'Mặc định' : 'Đã thêm') : 'Chưa chọn tệp'
            return <div className="file-actions" key={key}>
              <span>{label}<small>{status}</small></span>
              <div className="button-row">
                <input type="file" aria-label={label} className="file-input" accept={accept} disabled={!!busy} onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (!file) return
                  void run(key, async () => {
                    if (file.size > 25_000_000) throw new Error('Chọn tệp dưới 25 MB.')
                    const result = await api<{ url: string }>('/assets', 'POST', { name: file.name, content: await encodeFile(file) })
                    update(key, result.url)
                  })
                }} />
                {defaultAsset && theme[key] !== defaultAsset && <Button variant="quiet" onClick={() => update(key, defaultAsset)}>Mặc định</Button>}
                {theme[key] && <Button variant="quiet" className="button-icon" title="Gỡ khỏi template" aria-label={'Gỡ ' + label} onClick={() => update(key, '')}><Trash2 size={14} /></Button>}
              </div>
            </div>
          })}
          <div className="field-grid volume-grid">
            {volumes.map(([key, label]) => <Field key={key} label={label + ' · ' + Math.round(theme[key] * 100) + '%'}>
              <input type="range" min={0} max={1} step="0.01" value={theme[key]} onChange={(event) => update(key, +event.target.value)} />
            </Field>)}
          </div>
        </Panel>
      </div>
      <Panel className="preview-panel">
        <PanelTitle icon={<Clapperboard />} title="Live preview" action={<span className="preview-tag">{strokes ? 'Remotion Player' : 'Mẫu bố cục'}</span>} />
        <div className="preview-stage">
          {strokes ? <PreviewPlayer video={preview} /> : <PreviewPoster theme={theme} questionText={questionText} />}
        </div>
        <Message tone="warning">{strokeError || (strokes?.some((character) => !character.paths.length) ? 'Thiếu nét KanjiVG cho mẫu xem trước.' : '')}</Message>
        <div className="preview-footer"><span>1080 × 1920 · 30 FPS</span><span className="icon-heading"><AudioLines size={14} /> Nhạc và hiệu ứng</span></div>
      </Panel>
    </div>
  </>
}

