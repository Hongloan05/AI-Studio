import { useEffect, useState } from 'react'
import { BookOpen, FileUp, PenTool, Plus, Save, ScanLine, Trash2 } from 'lucide-react'
import { StrokePreview } from '../../remotion/StrokeAnimation'
import type { KanjiEntry, StrokeCharacter } from '../../shared/contracts'
import { Button, EmptyState, Field, Message, PageTitle, Panel, PanelTitle } from '../components/Controls'
import { api, getError } from '../services/api'

type ImportFormat = 'json' | 'csv' | 'txt'
type Draft = { id?: string; kanji: string; reading: string; meaning: string; lesson: string; alternateReadings: string; strokeCount: string }
const blankEntry: Draft = { kanji: '', reading: '', meaning: '', lesson: '', alternateReadings: '', strokeCount: '' }
const pageSize = 30

export function KanjiPage() {
  const [entries, setEntries] = useState<KanjiEntry[]>()
  const [query, setQuery] = useState('')
  const [lesson, setLesson] = useState('')
  const [page, setPage] = useState(0)
  const [draft, setDraft] = useState<Draft>()
  const [stroke, setStroke] = useState<{ word: string; characters: StrokeCharacter[] }>()
  const [format, setFormat] = useState<ImportFormat>('txt')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [unresolved, setUnresolved] = useState<string[]>([])

  useEffect(() => {
    let active = true
    void api<KanjiEntry[]>('/kanji').then((result) => {
      if (active) setEntries(result)
    }, (error: unknown) => {
      if (active) setError(getError(error))
    })
    return () => { active = false }
  }, [])

  async function perform(action: string, work: () => Promise<void>) {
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

  async function save() {
    if (!draft) return
    const { lesson, alternateReadings, strokeCount, ...word } = draft
    await api('/kanji', 'POST', {
      ...word, lesson: lesson ? Number(lesson) : undefined, strokeCount: strokeCount ? Number(strokeCount) : undefined,
      alternateReadings: alternateReadings.split(/[,、;\s]+/u).filter(Boolean),
    })
    setEntries(await api<KanjiEntry[]>('/kanji'))
    setDraft(undefined)
    setUnresolved((current) => current.filter((item) => item !== draft.kanji.trim()))
    setNotice('Đã lưu từ ' + draft.kanji + '.')
  }

  async function importEntries() {
    const result = await api<{ added: number; skipped: number; unresolved: string[] }>('/kanji/import', 'POST', { format, content })
    setEntries(await api<KanjiEntry[]>('/kanji'))
    setUnresolved(result.unresolved)
    setNotice('Đã nhập ' + result.added + ' từ · bỏ qua ' + result.skipped + ' mục.')
    setPage(0)
  }

  function edit(entry: KanjiEntry) {
    setDraft({
      id: entry.id, kanji: entry.kanji, reading: entry.reading, meaning: entry.meaning,
      lesson: String(entry.lesson ?? ''), alternateReadings: entry.alternateReadings?.join(', ') ?? '', strokeCount: String(entry.strokeCount ?? ''),
    })
  }

  const lessons = [...new Set(entries?.flatMap((entry) => entry.lesson === undefined ? [] : [entry.lesson]))].sort((first, second) => first - second)
  const term = query.toLocaleLowerCase('vi').trim()
  const filtered = entries?.filter((entry) => (!lesson || Number(lesson) === entry.lesson) &&
    [entry.kanji, entry.reading, entry.meaning, ...(entry.alternateReadings ?? [])].some((value) => value.toLocaleLowerCase('vi').includes(term))) ?? []
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
  const currentPage = Math.min(page, lastPage)

  return <>
    <PageTitle title="Kanji Library" detail="Tìm từ, chỉnh cách đọc Hiragana và xem nét viết KanjiVG." action={<Button variant="primary" onClick={() => setDraft(blankEntry)}><Plus size={16} /> Thêm từ</Button>} />
    <div className="stack">
      <Message>{error}</Message>
      <Message tone="success">{notice}</Message>
      <Message tone="warning">{!!unresolved.length && <>Cần bổ sung cách đọc cho {unresolved.join('、')}. <button type="button" className="text-action" onClick={() => setDraft({ ...blankEntry, kanji: unresolved[0] })}>Thêm từ</button></>}</Message>
      {draft && <Panel>
        <PanelTitle icon={<PenTool />} title={draft.id ? 'Chỉnh từ vựng' : 'Thêm từ vựng'} />
        <form className="stack" onSubmit={(event) => { event.preventDefault(); void perform('save', save) }}>
          <div className="field-grid">
            <Field label="Từ tiếng Nhật"><input lang="ja" required maxLength={30} autoFocus value={draft.kanji} onChange={(event) => setDraft({ ...draft, kanji: event.target.value })} /></Field>
            <Field label="Cách đọc Hiragana"><input lang="ja" required maxLength={100} value={draft.reading} onChange={(event) => setDraft({ ...draft, reading: event.target.value })} /></Field>
            <Field label="Nghĩa tiếng Việt"><input maxLength={400} value={draft.meaning} onChange={(event) => setDraft({ ...draft, meaning: event.target.value })} /></Field>
            <Field label="Lesson"><input type="number" min={1} max={999} value={draft.lesson} onChange={(event) => setDraft({ ...draft, lesson: event.target.value })} /></Field>
            <Field label="Các cách đọc khác" hint="Ngăn cách bằng dấu phẩy."><input lang="ja" value={draft.alternateReadings} onChange={(event) => setDraft({ ...draft, alternateReadings: event.target.value })} /></Field>
            <Field label="Số nét đã xác minh"><input type="number" min={1} value={draft.strokeCount} onChange={(event) => setDraft({ ...draft, strokeCount: event.target.value })} /></Field>
          </div>
          <div className="button-row">
            <Button type="submit" variant="primary" busy={busy === 'save'} disabled={!!busy}><Save size={15} /> Lưu từ</Button>
            <Button onClick={() => setDraft(undefined)} disabled={!!busy}>Hủy</Button>
          </div>
        </form>
      </Panel>}
      {stroke && <Panel className="stack">
        <PanelTitle icon={<ScanLine />} title={'Nét viết ' + stroke.word} action={<Button variant="quiet" onClick={() => setStroke(undefined)}>Đóng</Button>} />
        <div className="strokes-wrap"><StrokePreview characters={stroke.characters} /></div>
        <Message tone="warning">{stroke.characters.some((item) => /\p{Script=Han}/u.test(item.character) && !item.paths.length) && 'Chưa có dữ liệu KanjiVG cho một hoặc nhiều chữ Hán trong từ này.'}</Message>
      </Panel>}
      <Panel>
        <PanelTitle icon={<BookOpen />} title="Từ vựng local" action={<span className="preview-tag">{entries?.length ?? '…'} từ</span>} />
        <div className="control-toolbar">
          <Field label="Tìm từ"><input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }} placeholder="Kanji, Hiragana hoặc nghĩa tiếng Việt" /></Field>
          <Field label="Lesson"><select value={lesson} onChange={(event) => { setLesson(event.target.value); setPage(0) }}><option value="">Tất cả bài</option>
            {lessons.map((value) => <option key={value} value={value}>Bài {value}</option>)}
          </select></Field>
        </div>
        {filtered.length ? <>
          <div className="table-wrap"><table className="data-table">
            <thead><tr><th>Kanji</th><th>Hiragana</th><th>Nghĩa</th><th>Lesson</th><th aria-label="Thao tác" /></tr></thead>
            <tbody>{filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((entry) => <tr key={entry.id}>
              <td className="word" lang="ja">{entry.kanji}</td><td lang="ja">{entry.reading}</td><td>{entry.meaning}</td><td>{entry.lesson ?? '—'}</td>
              <td><div className="button-row">
                <Button className="button-icon" variant="quiet" busy={busy === 'stroke-' + entry.id} disabled={!!busy} title="Xem nét viết" aria-label={'Xem nét viết ' + entry.kanji} onClick={() => void perform('stroke-' + entry.id, async () => {
                  const characters = await api<StrokeCharacter[]>('/kanji/strokes?word=' + encodeURIComponent(entry.kanji))
                  setStroke({ word: entry.kanji, characters })
                })}><ScanLine size={15} /></Button>
                <Button className="button-icon" variant="quiet" disabled={!!busy} title="Chỉnh từ" aria-label={'Chỉnh từ ' + entry.kanji} onClick={() => edit(entry)}><PenTool size={15} /></Button>
                <Button className="button-icon" variant="quiet" disabled={!!busy} title="Xóa từ" aria-label={'Xóa từ ' + entry.kanji} onClick={() => {
                  if (!window.confirm('Xóa ' + entry.kanji + ' (' + entry.reading + ') khỏi thư viện?')) return
                  void perform('delete', async () => {
                    await api('/kanji/' + encodeURIComponent(entry.id), 'DELETE')
                    setEntries((current) => current?.filter((item) => item.id !== entry.id))
                    if (draft?.id === entry.id) setDraft(undefined)
                    setNotice('Đã xóa từ ' + entry.kanji + '.')
                  })
                }}><Trash2 size={15} /></Button>
              </div></td>
            </tr>)}</tbody>
          </table></div>
          {lastPage > 0 && <div className="composer-footer">
            <span className="muted">{currentPage * pageSize + 1}–{Math.min(filtered.length, (currentPage + 1) * pageSize)} / {filtered.length}</span>
            <div className="button-row"><Button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Trang trước</Button><Button disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}>Trang sau</Button></div>
          </div>}
        </> : <EmptyState icon={<BookOpen size={20} />} title={entries ? 'Không tìm thấy từ phù hợp' : 'Đang tải thư viện'} />}
      </Panel>
      <Panel>
        <PanelTitle icon={<FileUp />} title="Import từ vựng" detail="Chọn tệp hoặc dán danh sách trực tiếp." />
        <form className="stack" onSubmit={(event) => { event.preventDefault(); void perform('import', importEntries) }}>
          <div className="field-grid">
            <Field label="Định dạng"><select value={format} onChange={(event) => setFormat(event.target.value as ImportFormat)}><option value="txt">TXT hoặc danh sách</option><option value="csv">CSV</option><option value="json">JSON</option></select></Field>
            <Field label="Tệp local"><input type="file" accept=".txt,.csv,.json" onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              void perform('file', async () => {
                if (file.size > 2_000_000) throw new Error('Tệp import vượt quá 2 MB.')
                const extension = file.name.split('.').at(-1)?.toLowerCase()
                if (extension === 'txt' || extension === 'csv' || extension === 'json') setFormat(extension)
                setContent(await file.text())
              })
            }} /></Field>
          </div>
          <Field label="Nội dung">
            <textarea value={content} onChange={(event) => setContent(event.target.value)} required
              placeholder={format === 'txt' ? '森, 島, 自然, 暑い' : format === 'csv' ? 'kanji,reading,meaning,lesson' : '[{"kanji":"森","reading":"もり","meaning":"Rừng","lesson":5}]'} />
          </Field>
          <div className="button-row"><Button type="submit" variant="primary" busy={busy === 'import'} disabled={!!busy || !content.trim()}><FileUp size={15} /> Import</Button></div>
        </form>
      </Panel>
    </div>
  </>
}

