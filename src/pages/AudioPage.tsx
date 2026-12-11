import { useEffect, useState } from 'react'
import { AudioLines, RefreshCw, Trash2, Volume2 } from 'lucide-react'
import type { AudioEntry } from '../../shared/contracts'
import { Button, EmptyState, Field, Message, PageTitle, Panel, PanelTitle } from '../components/Controls'
import { api, formatDuration, getError } from '../services/api'

export function AudioPage() {
  const [entries, setEntries] = useState<AudioEntry[]>()
  const [kind, setKind] = useState<AudioEntry['kind']>('answer')
  const [text, setText] = useState('')
  const [batch, setBatch] = useState(false)
  const [revisions, setRevisions] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    void api<AudioEntry[]>('/audio/library').then((result) => {
      if (active) setEntries(result)
    }, (error: unknown) => {
      if (active) setError(getError(error))
    })
    return () => { active = false }
  }, [])

  async function run(action: string, work: () => Promise<string>) {
    setBusy(action)
    setError('')
    setNotice('')
    try {
      setNotice(await work())
    } catch (error) {
      setError(getError(error))
    } finally {
      try {
        setEntries(await api<AudioEntry[]>('/audio/library'))
      } catch (error) {
        setError((previous) => previous || getError(error))
      }
      setBusy('')
    }
  }

  return <>
    <PageTitle title="Audio Library" detail="Tạo, nghe thử và tái sử dụng WAV cho câu hỏi và đáp án." />
    <div className="stack">
      <Message>{error}</Message>
      <Message tone="success">{notice}</Message>
      <Panel>
        <PanelTitle icon={<Volume2 />} title="Tạo audio" />
        <form className="stack" onSubmit={(event) => {
          event.preventDefault()
          void run('generate', async () => {
            if (batch) {
              const texts = text.split(/[,、\n]+/u).map((value) => value.trim()).filter(Boolean)
              const result = await api<AudioEntry[]>('/audio/batch', 'POST', { kind, texts })
              return 'Đã chuẩn bị ' + result.length + ' audio.'
            }
            await api('/audio/generate', 'POST', { kind, text: text.trim() || undefined })
            return 'Audio đã có trong thư viện.'
          })
        }}>
          <div className="field-grid">
            <Field label="Loại audio"><select value={kind} onChange={(event) => setKind(event.target.value as AudioEntry['kind'])}><option value="answer">Đáp án Hiragana</option><option value="question">Câu hỏi tiếng Nhật</option></select></Field>
            <Field label="Chế độ"><select value={batch ? 'batch' : 'single'} onChange={(event) => setBatch(event.target.value === 'batch')}><option value="single">Một đoạn</option><option value="batch">Tạo hàng loạt</option></select></Field>
          </div>
          <Field label={batch ? 'Danh sách nội dung, mỗi dòng một đoạn' : 'Nội dung tiếng Nhật'} hint={!batch && kind === 'question' ? 'Bỏ trống để sử dụng câu hỏi trong Settings.' : undefined}>
            {batch ? <textarea lang="ja" value={text} placeholder={kind === 'answer' ? 'もり\nしま\nしぜん' : 'これはなんですか？'} onChange={(event) => setText(event.target.value)} />
              : <input lang="ja" value={text} maxLength={200} placeholder={kind === 'answer' ? 'しぜん' : 'これはなんですか？'} onChange={(event) => setText(event.target.value)} />}
          </Field>
          <div className="button-row"><Button type="submit" variant="primary" busy={busy === 'generate'} disabled={!!busy || ((batch || kind === 'answer') && !text.trim())}><Volume2 size={16} /> {batch ? 'Batch Generate' : 'Generate Audio'}</Button></div>
        </form>
      </Panel>
      <Panel>
        <PanelTitle icon={<AudioLines />} title="Audio đã lưu" action={<span className="preview-tag">{entries?.length ?? '…'} WAV</span>} />
        {entries?.length ? <div className="table-wrap"><table className="data-table">
          <thead><tr><th>Nội dung</th><th>Loại</th><th>Thời lượng</th><th>Phát WAV</th><th aria-label="Thao tác" /></tr></thead>
          <tbody>{entries.map((entry) => <tr key={entry.id}>
            <td lang="ja">{entry.text}</td>
            <td>{entry.kind === 'question' ? 'Câu hỏi' : 'Đáp án'}</td>
            <td>{formatDuration(entry.duration)}</td>
            <td><audio className="audio-control" controls preload="none" src={entry.url + (revisions[entry.id] ? '?v=' + revisions[entry.id] : '')} /></td>
            <td><div className="button-row">
              <Button variant="quiet" className="button-icon" busy={busy === 'regenerate-' + entry.id} disabled={!!busy} title="Tạo lại theo cấu hình hiện tại" aria-label={'Tạo lại ' + entry.text} onClick={() => void run('regenerate-' + entry.id, async () => {
                const regenerated = await api<AudioEntry>('/audio/generate', 'POST', { kind: entry.kind, text: entry.text, regenerate: true })
                setRevisions((current) => ({ ...current, [regenerated.id]: Date.now() }))
                return 'Đã tạo lại audio cho ' + entry.text + '.'
              })}><RefreshCw size={15} /></Button>
              <Button variant="quiet" className="button-icon" disabled={!!busy} title="Xóa cache" aria-label={'Xóa cache ' + entry.text} onClick={() => {
                if (!window.confirm('Xóa audio đã lưu cho ' + entry.text + '?')) return
                void run('delete-' + entry.id, async () => {
                  await api('/audio/library/' + encodeURIComponent(entry.id), 'DELETE')
                  return 'Đã xóa WAV trong cache.'
                })
              }}><Trash2 size={15} /></Button>
            </div></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState icon={<AudioLines size={20} />} title={entries ? 'Chưa có audio trong cache' : 'Đang tải cache'} />}
      </Panel>
    </div>
  </>
}

