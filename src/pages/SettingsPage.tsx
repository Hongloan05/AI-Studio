import { useEffect, useState } from 'react'
import { AudioLines, Download, Eye, EyeOff, FolderOpen, KeyRound, Link2, Monitor, RefreshCw, Save, Settings2, ShieldCheck, Trash2, Volume2 } from 'lucide-react'
import type { ApiKeyHistoryItem, AudioEntry, KeyHealthStatus, Settings } from '../../shared/contracts'
import { Button, CollapsiblePanel, Field, Message, NumberField, PageTitle, Panel, Toggle } from '../components/Controls'
import { api, formatDuration, getError } from '../services/api'

const voices = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat']
type Models = { text: string[]; tts: string[]; recommended?: { text: string; tts: string } }
type ConnectionTest = { ok: boolean; text: boolean; tts: boolean; textModel?: string; ttsModel?: string }
type Action = 'models' | 'test' | 'save-key' | 'check-key' | 'remove' | 'save' | 'exe' | 'check-all-keys' | 'check-row-key' | 'use-key' | 'delete-key' | AudioEntry['kind']
type Feedback = { action: Action | 'load'; tone: 'error' | 'success'; message: string }

const keyStatusLabels: Record<KeyHealthStatus, string> = {
  unknown: 'Chưa kiểm tra',
  alive: 'Còn dùng được',
  exhausted: 'Hết quota',
  dead: 'Đã chết',
  error: 'Lỗi kiểm tra',
}

const keyStatusClasses: Record<KeyHealthStatus, string> = {
  unknown: 'job-status',
  alive: 'job-status completed',
  exhausted: 'job-status warning',
  dead: 'job-status failed',
  error: 'job-status warning',
}

export function SettingsPage() {
  const [draft, setDraft] = useState<Settings>()
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [keyHistory, setKeyHistory] = useState<ApiKeyHistoryItem[]>([])
  const [revealedKeys, setRevealedKeys] = useState<Record<string, string>>({})
  const [checkingKeyId, setCheckingKeyId] = useState('')
  const [models, setModels] = useState<Models>({ text: [], tts: [] })
  const [testReading, setTestReading] = useState('しぜん')
  const [samples, setSamples] = useState<Partial<Record<AudioEntry['kind'], AudioEntry>>>({})
  const [busy, setBusy] = useState<Action>()
  const [feedback, setFeedback] = useState<Feedback>()

  const key = apiKey.trim()
  const hasCredential = Boolean(key || draft?.hasApiKey)
  const activeKeyItem = keyHistory.find((item) => item.active)

  useEffect(() => {
    let active = true
    void Promise.all([
      api<Settings>('/settings'),
      api<ApiKeyHistoryItem[]>('/gemini/keys').catch(() => [] as ApiKeyHistoryItem[]),
    ]).then(([value, keys]) => {
      if (!active) return
      setDraft(value)
      setKeyHistory(keys)
      if (value.hasApiKey) {
        void api<Models>('/gemini/models').then((available) => {
          if (active) setModels(available)
        }, () => undefined)
      }
    }, (error: unknown) => {
      if (active) setFeedback({ action: 'load', tone: 'error', message: getError(error) })
    })
    return () => { active = false }
  }, [])

  async function refreshKeyHistory() {
    try {
      setKeyHistory(await api<ApiKeyHistoryItem[]>('/gemini/keys'))
    } catch {
      // Ignore secondary refresh error.
    }
  }

  function update(changes: Partial<Settings>) {
    setDraft((current) => current && { ...current, ...changes })
    setFeedback(undefined)
  }

  async function submit(action: Action, run: () => Promise<string>) {
    setBusy(action)
    setFeedback(undefined)
    try {
      setFeedback({ action, tone: 'success', message: await run() })
    } catch (error) {
      setFeedback({ action, tone: 'error', message: getError(error) })
    } finally {
      setBusy(undefined)
    }
  }

  function body() {
    const settings = { ...draft }
    delete settings.hasApiKey
    return { ...settings, apiKey: key || undefined }
  }

  function connectionSettings() {
    return {
      apiKey: key || undefined,
      textModel: draft?.textModel,
      ttsModel: draft?.ttsModel,
      voice: draft?.voice,
      voiceInstruction: draft?.voiceInstruction,
    }
  }

  async function saveKey() {
    if (!key || busy) return
    await submit('save-key', async () => {
      const settings = await api<Settings>('/settings', 'POST', { apiKey: key })
      setDraft((current) => current && { ...current, hasApiKey: settings.hasApiKey })
      setApiKey('')
      setShowKey(false)
      await refreshKeyHistory()
      return 'Đã lưu API Key trên máy.'
    })
  }

  async function toggleRevealHistoryKey(id: string) {
    if (revealedKeys[id]) {
      setRevealedKeys((previous) => {
        const next = { ...previous }
        delete next[id]
        return next
      })
      return
    }
    try {
      const result = await api<{ id: string; key: string }>('/gemini/keys/' + encodeURIComponent(id) + '/reveal', 'POST')
      setRevealedKeys((previous) => ({ ...previous, [id]: result.key }))
    } catch (error) {
      setFeedback({ action: 'check-row-key', tone: 'error', message: getError(error) })
    }
  }

  async function checkSingleHistoryKey(id: string) {
    setCheckingKeyId(id)
    try {
      await submit('check-row-key', async () => {
        const updated = await api<ApiKeyHistoryItem>('/gemini/keys/' + encodeURIComponent(id) + '/check', 'POST')
        setKeyHistory((items) => items.map((item) => item.id === updated.id ? updated : item))
        return `${updated.masked}: ${keyStatusLabels[updated.status]}${updated.statusMessage ? ' — ' + updated.statusMessage : ''}`
      })
    } finally {
      setCheckingKeyId('')
    }
  }

  async function checkAllHistoryKeys() {
    if (!keyHistory.length) return
    await submit('check-all-keys', async () => {
      const updated = await api<ApiKeyHistoryItem[]>('/gemini/keys/check-all', 'POST')
      setKeyHistory(updated)
      const alive = updated.filter((item) => item.status === 'alive').length
      const deadOrExhausted = updated.filter((item) => item.status === 'dead' || item.status === 'exhausted').length
      return `Đã kiểm tra ${updated.length} key: ${alive} key còn sống, ${deadOrExhausted} key đã chết / hết quota.`
    })
  }

  async function activateHistoryKey(id: string) {
    await submit('use-key', async () => {
      const result = await api<{ settings: Settings; keys: ApiKeyHistoryItem[] }>('/gemini/keys/' + encodeURIComponent(id) + '/use', 'POST')
      setDraft(result.settings)
      setKeyHistory(result.keys)
      setModels({ text: [], tts: [] })
      return 'Đã chuyển sang sử dụng API Key đã chọn.'
    })
  }

  async function deleteHistoryKey(item: ApiKeyHistoryItem) {
    const promptText = item.active
      ? 'Key này đang được sử dụng làm khóa chính. Xóa khỏi máy và lịch sử?'
      : 'Xóa API Key này khỏi lịch sử trên máy?'
    if (!window.confirm(promptText)) return
    await submit('delete-key', async () => {
      const result = await api<{ settings: Settings; keys: ApiKeyHistoryItem[] }>('/gemini/keys/' + encodeURIComponent(item.id), 'DELETE')
      setDraft(result.settings)
      setKeyHistory(result.keys)
      setRevealedKeys((previous) => {
        const next = { ...previous }
        delete next[item.id]
        return next
      })
      if (item.active) setModels({ text: [], tts: [] })
      return 'Đã xóa key khỏi lịch sử.'
    })
  }

  async function checkKey() {
    await submit('check-key', async () => {
      const result = await api<{ ok: boolean }>('/gemini/check-key', 'POST', key ? { apiKey: key } : {})
      if (!result.ok) throw new Error('Google chưa xác nhận API Key.')
      return 'Google đã chấp nhận API Key.'
    })
  }

  async function verifyConnection() {
    await submit('test', async () => {
      const result = await api<ConnectionTest>('/gemini/test', 'POST', connectionSettings())
      if (!result.ok || !result.text || !result.tts) throw new Error('Gemini chưa xác nhận thành công cả Text và TTS.')
      return result.textModel && result.ttsModel
        ? 'Kết nối thành công. ' + result.textModel + ' (Text) · ' + result.ttsModel + ' (TTS)'
        : 'Gemini Text và TTS đã phản hồi thành công.'
    })
  }

  async function testAudio(kind: AudioEntry['kind']) {
    setSamples((previous) => ({ ...previous, [kind]: undefined }))
    await submit(kind, async () => {
      const sample = await api<AudioEntry>('/audio/generate', 'POST', {
        kind,
        text: kind === 'answer' ? testReading.trim() : draft?.questionText,
        settings: {
          ...connectionSettings(),
          answerSuffix: draft?.answerSuffix,
          answerRepeat: draft?.answerRepeat,
          answerRepeatGapSeconds: draft?.answerRepeatGapSeconds,
          audioCacheEnabled: draft?.audioCacheEnabled,
        },
      })
      setSamples((previous) => ({ ...previous, [kind]: sample }))
      return 'Audio nghe thử đã sẵn sàng · ' + formatDuration(sample.duration) + '.'
    })
  }

  async function downloadWindowsExe() {
    await submit('exe', async () => {
      const response = await fetch('/api/desktop/exe')
      if (!response.ok) {
        const payload = await response.json().catch(() => undefined)
        throw new Error(payload?.error?.message ?? 'Không thể tạo tệp KanjiAIStudio.exe (' + response.status + ').')
      }
      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      try {
        const link = document.createElement('a')
        link.href = url
        link.download = 'KanjiAIStudio.exe'
        document.body.appendChild(link)
        link.click()
        link.remove()
      } finally {
        window.URL.revokeObjectURL(url)
      }
      return 'Đã tải KanjiAIStudio.exe. Đặt ở Desktop hoặc Downloads rồi nhấp đúp để chạy không cần mở code.'
    })
  }

  return <>
    <PageTitle title="Settings" detail="Kết nối Gemini và đặt cấu hình mặc định cho video." />
    <div className="stack">
      {feedback?.action === 'load' && <Message tone={feedback.tone}>{feedback.message}</Message>}
      {!draft && !feedback && <Panel><p className="muted">Đang tải cấu hình…</p></Panel>}
      {draft && <form className="stack" onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        void submit('save', async () => {
          setDraft(await api<Settings>('/settings', 'POST', body()))
          setApiKey('')
          setShowKey(false)
          await refreshKeyHistory()
          return 'Đã lưu cấu hình local.'
        })
      }}>
        <CollapsiblePanel
          icon={<KeyRound />}
          title="Gemini API"
          detail={draft.hasApiKey
            ? `Đã lưu khóa · Text: ${draft.textModel || 'tự động'} · TTS: ${draft.ttsModel || 'tự động'}`
            : 'Chưa kết nối Gemini API Key'}
          defaultOpen={!draft.hasApiKey}
          action={<a className="button button-quiet" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer"><Link2 size={15} /> Lấy API Key</a>}
        >
          <div className="stack">
            <details className="config">
              <summary>Cách lấy và kết nối API Key</summary>
              <ol className="warnings muted">
                <li>Mở Google AI Studio qua nút Lấy API Key. Chọn Create API key rồi chọn project.</li>
                <li>Dán API Key vào ô bên dưới và bấm Lưu key.</li>
                <li>Bấm Kiểm tra key để xác nhận Google chấp nhận khóa.</li>
              </ol>
            </details>
            <div className="inline-input" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <Field label="Gemini API Key">
                  <input type={showKey ? 'text' : 'password'} autoComplete="off" value={apiKey} disabled={!!busy} aria-describedby="key-storage"
                    onChange={(event) => { setApiKey(event.target.value); setFeedback(undefined); setModels({ text: [], tts: [] }) }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      void saveKey()
                    }}
                    placeholder={draft.hasApiKey ? 'Đã lưu khóa · nhập để thay đổi' : 'Nhập Gemini API Key'} />
                </Field>
              </div>
              <Button variant="quiet" className="button-icon" onClick={() => {
                if (!key && activeKeyItem) {
                  void toggleRevealHistoryKey(activeKeyItem.id)
                  return
                }
                setShowKey(!showKey)
              }} title={(!key && activeKeyItem ? revealedKeys[activeKeyItem.id] : showKey) ? 'Ẩn khóa' : 'Hiện khóa'} aria-label={(!key && activeKeyItem ? revealedKeys[activeKeyItem.id] : showKey) ? 'Ẩn khóa' : 'Hiện khóa'}>
                {(!key && activeKeyItem ? revealedKeys[activeKeyItem.id] : showKey) ? <EyeOff size={17} /> : <Eye size={17} />}
              </Button>
              <Button variant="primary" busy={busy === 'save-key'} disabled={!!busy || !key} onClick={() => void saveKey()}>Lưu key</Button>
              <Button busy={busy === 'check-key'} disabled={!!busy || !hasCredential} onClick={() => void checkKey()}>Kiểm tra key</Button>
            </div>
            <p className="muted" id="key-storage">
              {!key && activeKeyItem && revealedKeys[activeKeyItem.id]
                ? <>Khóa đang dùng: <code className="key-code">{revealedKeys[activeKeyItem.id]}</code></>
                : draft.hasApiKey
                  ? 'Khóa đã được mã hóa bằng Windows DPAPI. Nhập khóa mới để thay thế.'
                  : 'Khóa được lưu trong kho mã hóa của tài khoản Windows hiện tại.'}
            </p>
            {(feedback?.action === 'save-key' || feedback?.action === 'check-key') && <Message tone={feedback.tone}>{feedback.message}</Message>}
            <div className="field-grid">
              <Field label="Text Model"><select value={draft.textModel} disabled={!!busy} onChange={(event) => update({ textModel: event.target.value })}>
                <option value="">{models.recommended?.text ? 'Tự chọn model mới nhất (' + models.recommended.text + ')' : 'Tự chọn model mới nhất khả dụng'}</option>
                {Array.from(new Set([draft.textModel, ...models.text])).filter(Boolean).map((name) => <option key={name}>{name}</option>)}
              </select></Field>
              <Field label="TTS Model"><select value={draft.ttsModel} disabled={!!busy} onChange={(event) => update({ ttsModel: event.target.value })}>
                <option value="">{models.recommended?.tts ? 'Tự chọn model mới nhất (' + models.recommended.tts + ')' : 'Tự chọn model mới nhất khả dụng'}</option>
                {Array.from(new Set([draft.ttsModel, ...models.tts])).filter(Boolean).map((name) => <option key={name}>{name}</option>)}
              </select></Field>
            </div>
            <div className="button-row">
              <Button busy={busy === 'models'} disabled={!!busy || !hasCredential} onClick={() => void submit('models', async () => {
                const available = key ? await api<Models>('/gemini/models', 'POST', { apiKey: key }) : await api<Models>('/gemini/models')
                setModels(available)
                return 'Đã tải ' + available.text.length + ' Text Model và ' + available.tts.length + ' TTS Model.'
              })}>Tải danh sách model</Button>
              <Button busy={busy === 'test'} disabled={!!busy || !hasCredential} onClick={() => void verifyConnection()}>
                <Link2 size={15} /> Test Connection
              </Button>
              {draft.hasApiKey && <Button variant="danger" busy={busy === 'remove'} disabled={!!busy} onClick={() => {
                if (!window.confirm('Xóa khóa Gemini đã lưu trên máy này?')) return
                void submit('remove', async () => {
                  const next = await api<Settings>('/gemini/key', 'DELETE')
                  update({ hasApiKey: next.hasApiKey })
                  setApiKey('')
                  setShowKey(false)
                  setModels({ text: [], tts: [] })
                  await refreshKeyHistory()
                  return 'Đã xóa API Key.'
                })
              }}><Trash2 size={15} /> Remove API Key</Button>}
            </div>
            <p className="muted">Test Connection thử tạo nội dung bằng Text Model và âm thanh bằng TTS Model.</p>
            {busy === 'test' && <p className="muted" role="status">Đang kiểm tra khả năng sinh nội dung và tạo WAV bằng Gemini…</p>}
            {feedback && ['models', 'test', 'remove'].includes(feedback.action) && <Message tone={feedback.tone}>{feedback.message}</Message>}
            <details className="config" open>
              <summary>Lịch sử API Key đã thêm ({keyHistory.length})</summary>
              <div className="stack">
                <div className="composer-footer" style={{ marginTop: 0 }}>
                  <small className="muted">Theo dõi các khóa đã lưu (mã hóa bằng DPAPI), bấm mắt để ẩn/hiện số key hoặc kiểm tra key còn sống hay đã chết.</small>
                  <Button busy={busy === 'check-all-keys'} disabled={!!busy || !keyHistory.length} onClick={() => void checkAllHistoryKeys()}>
                    <ShieldCheck size={15} /> Kiểm tra tất cả key
                  </Button>
                </div>
                {feedback && ['check-all-keys', 'check-row-key', 'use-key', 'delete-key'].includes(feedback.action) && (
                  <Message tone={feedback.tone}>{feedback.message}</Message>
                )}
                {!keyHistory.length && <p className="muted">Chưa có key nào trong lịch sử.</p>}
                {!!keyHistory.length && <div className="key-history-list">
                  {keyHistory.map((item) => {
                    const revealed = revealedKeys[item.id]
                    return <div className="key-history-row" key={item.id}>
                      <div className="key-history-meta">
                        <div className="key-history-top">
                          <code className="key-code">{revealed ?? item.masked}</code>
                          {item.active && <span className="job-status">Đang dùng</span>}
                          <span className={keyStatusClasses[item.status]}>{keyStatusLabels[item.status]}</span>
                        </div>
                        <small className="muted">
                          Thêm: {new Date(item.addedAt).toLocaleString('vi-VN')}
                          {item.lastCheckedAt && <> · Check: {new Date(item.lastCheckedAt).toLocaleString('vi-VN')}</>}
                          {item.statusMessage && <> · {item.statusMessage}</>}
                        </small>
                      </div>
                      <div className="button-row">
                        <Button variant="quiet" className="button-icon" disabled={!!busy} onClick={() => void toggleRevealHistoryKey(item.id)}
                          title={revealed ? 'Ẩn số key' : 'Hiện số key'} aria-label={revealed ? 'Ẩn số key' : 'Hiện số key'}>
                          {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
                        </Button>
                        <Button busy={busy === 'check-row-key' && checkingKeyId === item.id} disabled={!!busy} onClick={() => void checkSingleHistoryKey(item.id)}>
                          <RefreshCw size={14} /> Kiểm tra
                        </Button>
                        {!item.active && <Button disabled={!!busy} onClick={() => void activateHistoryKey(item.id)}>Dùng key này</Button>}
                        <Button variant="danger" className="button-icon" disabled={!!busy} onClick={() => void deleteHistoryKey(item)}
                          title="Xóa khỏi lịch sử" aria-label="Xóa khỏi lịch sử">
                          <Trash2 size={15} />
                        </Button>
                      </div>
                    </div>
                  })}
                </div>}
              </div>
            </details>
          </div>
        </CollapsiblePanel>
        <div className="two-col">
          <CollapsiblePanel
            icon={<AudioLines />}
            title="Giọng đọc tiếng Nhật"
            detail={`${draft.voice} · Câu hỏi: ${draft.voiceEnabled ? 'bật' : 'tắt'} · Đáp án: ${draft.answerVoice ? `${draft.answerRepeat} lần` : 'tắt'}${draft.answerVoice && draft.answerRepeat > 1 ? ` (cách ${draft.answerRepeatGapSeconds}s)` : ''}`}
            defaultOpen={false}
          >
            <div className="stack">
              <Field label="Voice name"><input list="gemini-voices" value={draft.voice} onChange={(event) => update({ voice: event.target.value })} disabled={!!busy} required maxLength={40} />
                <datalist id="gemini-voices">{voices.map((voice) => <option key={voice} value={voice} />)}</datalist>
              </Field>
              <Field label="Câu hỏi mặc định"><input lang="ja" required maxLength={200} value={draft.questionText} onChange={(event) => update({ questionText: event.target.value })} /></Field>
              <Field label="Voice instruction"><textarea value={draft.voiceInstruction} maxLength={2000} disabled={!!busy} onChange={(event) => update({ voiceInstruction: event.target.value })} /></Field>
              <Toggle label="Giọng đọc câu hỏi" checked={draft.voiceEnabled} onChange={(voiceEnabled) => update({ voiceEnabled })} />
              <Toggle label="Giọng đọc đáp án" checked={draft.answerVoice} onChange={(answerVoice) => update({ answerVoice })} />
              <Toggle label="Thêm です。sau đáp án" checked={draft.answerSuffix} onChange={(answerSuffix) => update({ answerSuffix })} />
              <NumberField label="Số lần đọc đáp án" min={1} max={4} value={draft.answerRepeat} onChange={(answerRepeat) => update({ answerRepeat })} />
              {draft.answerRepeat > 1 && (
                <NumberField
                  label="Khoảng cách giữa các lần đọc (giây)"
                  min={0}
                  max={10}
                  step="0.1"
                  value={draft.answerRepeatGapSeconds}
                  onChange={(answerRepeatGapSeconds) => update({ answerRepeatGapSeconds })}
                />
              )}
              <div className="stack">
                <Button busy={busy === 'question'} disabled={!!busy} onClick={() => void testAudio('question')}><Volume2 size={15} /> Test Question Audio</Button>
                {feedback?.action === 'question' && <Message tone={feedback.tone}>{feedback.message}</Message>}
                {samples.question && <audio key={samples.question.id} aria-label="Nghe thử câu hỏi" className="audio-control" controls src={samples.question.url} />}
                <Field label="Hiragana đọc thử"><input lang="ja" value={testReading} onChange={(event) => setTestReading(event.target.value)} /></Field>
                <Button busy={busy === 'answer'} disabled={!!busy || !testReading.trim()} onClick={() => void testAudio('answer')}><Volume2 size={15} /> Test Answer Audio</Button>
                {feedback?.action === 'answer' && <Message tone={feedback.tone}>{feedback.message}</Message>}
                {samples.answer && <audio key={samples.answer.id} aria-label="Nghe thử đáp án" className="audio-control" controls src={samples.answer.url} />}
              </div>
            </div>
          </CollapsiblePanel>
          <div className="stack">
            <CollapsiblePanel
              icon={<Settings2 />}
              title="Video mặc định"
              detail={`${draft.secondsPerQuestion}s/câu · Đếm ngược ${draft.countdownSeconds}s · Nghỉ ${draft.questionGapSeconds}s · ${draft.optionsCount} đáp án`}
              defaultOpen={false}
            >
              <div className="field-grid">
                <NumberField label="Giây mỗi câu (tối đa)" min={3} max={120} step="0.1" value={draft.secondsPerQuestion} onChange={(secondsPerQuestion) => update({ secondsPerQuestion })} />
                <NumberField label="Giây đếm ngược" min={1} max={60} step="0.1" value={draft.countdownSeconds} onChange={(countdownSeconds) => update({ countdownSeconds })} />
                <NumberField label="Nghỉ sau đáp án (giây)" min={0.2} max={10} step="0.1" value={draft.questionGapSeconds} onChange={(questionGapSeconds) => update({ questionGapSeconds })} />
                <NumberField label="Số đáp án" min={2} max={4} value={draft.optionsCount} onChange={(optionsCount) => update({ optionsCount })} />
                <NumberField label="Chiều rộng" min={240} max={2160} step={2} value={draft.resolution.width} onChange={(width) => update({ resolution: { ...draft.resolution, width } })} />
                <NumberField label="Chiều cao" min={240} max={2160} step={2} value={draft.resolution.height} onChange={(height) => update({ resolution: { ...draft.resolution, height } })} />
                <NumberField label="FPS" min={12} max={60} value={draft.fps} onChange={(fps) => update({ fps })} />
              </div>
              <Toggle label="Bật animation nét viết KanjiVG" checked={draft.strokeAnimation} onChange={(strokeAnimation) => update({ strokeAnimation })} />
            </CollapsiblePanel>
            <CollapsiblePanel
              icon={<FolderOpen />}
              title="Kết xuất và bộ nhớ đệm"
              detail={`${draft.outputDirectory} · ${draft.renderConcurrency} luồng · Cache WAV: ${draft.audioCacheEnabled ? 'bật' : 'tắt'}`}
              defaultOpen={false}
            >
              <div className="stack">
                <Field label="Thư mục xuất video" hint="Nhập output hoặc một thư mục con, ví dụ output/lesson-5.">
                  <input required value={draft.outputDirectory} onChange={(event) => update({ outputDirectory: event.target.value })} />
                </Field>
                <NumberField label="Số video render đồng thời" min={1} max={3} value={draft.renderConcurrency} onChange={(renderConcurrency) => update({ renderConcurrency })} />
                <Toggle label="Tái sử dụng WAV trong audio cache" checked={draft.audioCacheEnabled} onChange={(audioCacheEnabled) => update({ audioCacheEnabled })} />
              </div>
            </CollapsiblePanel>
          </div>
        </div>
        {feedback?.action === 'save' && <Message tone={feedback.tone}>{feedback.message}</Message>}
        <div className="button-row"><Button type="submit" variant="primary" busy={busy === 'save'} disabled={!!busy}><Save size={16} /> Save Configuration</Button></div>
      </form>}
      <CollapsiblePanel
        icon={<Monitor />}
        title="Ứng dụng chạy nhanh trên Windows (.exe)"
        detail="Khởi chạy Kanji AI Studio bằng 1 cú nhấp đúp mà không cần mở IDE hay terminal."
        defaultOpen={false}
      >
        <div className="stack">
          <ul className="warnings muted">
            <li>Tệp <code>KanjiAIStudio.exe</code> tự động khởi chạy máy chủ nền và mở trình duyệt tới ứng dụng.</li>
            <li>Có biểu tượng ở khay hệ thống (System Tray) để mở lại trang, mở thư mục output, xem log hoặc tắt máy chủ.</li>
            <li>Lưu ở Desktop, Downloads hoặc ngay trong thư mục dự án đều chạy được.</li>
          </ul>
          {feedback?.action === 'exe' && <Message tone={feedback.tone}>{feedback.message}</Message>}
          <div className="button-row">
            <Button variant="primary" busy={busy === 'exe'} disabled={!!busy} onClick={() => void downloadWindowsExe()}>
              <Download size={16} /> Tải KanjiAIStudio.exe
            </Button>
          </div>
        </div>
      </CollapsiblePanel>
    </div>
  </>
}

