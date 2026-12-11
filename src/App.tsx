import { lazy, Suspense, useEffect, useState } from 'react'
import { AudioLines, BookOpen, ChevronRight, Download, Layers3, ListVideo, Monitor, Moon, Settings2, Sparkles, Sun } from 'lucide-react'
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { StudioPage } from './pages/StudioPage'
import { api } from './services/api'
import './App.css'

const AudioPage = lazy(() => import('./pages/AudioPage').then((module) => ({ default: module.AudioPage })))
const KanjiPage = lazy(() => import('./pages/KanjiPage').then((module) => ({ default: module.KanjiPage })))
const QueuePage = lazy(() => import('./pages/QueuePage').then((module) => ({ default: module.QueuePage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })))
const TemplatesPage = lazy(() => import('./pages/TemplatesPage').then((module) => ({ default: module.TemplatesPage })))

const navigation = [
  { path: '/', title: 'AI Studio', icon: Sparkles },
  { path: '/templates', title: 'Templates', icon: Layers3 },
  { path: '/kanji', title: 'Kanji Library', icon: BookOpen },
  { path: '/audio', title: 'Audio Library', icon: AudioLines },
  { path: '/queue', title: 'Render Queue', icon: ListVideo },
  { path: '/settings', title: 'Settings', icon: Settings2 },
]

type ThemeMode = 'light' | 'dark' | 'auto'
const themeStorageKey = 'kanji-studio-theme-mode'
const themeOptions: Array<{ mode: ThemeMode; label: string; icon: typeof Sun }> = [
  { mode: 'light', label: 'Sáng', icon: Sun },
  { mode: 'dark', label: 'Tối', icon: Moon },
  { mode: 'auto', label: 'Tự động', icon: Monitor },
]

function readThemeMode(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(themeStorageKey)
    return saved === 'light' || saved === 'dark' || saved === 'auto' ? saved : 'dark'
  } catch {
    return 'dark'
  }
}

function Workspace() {
  const location = useLocation()
  const [connected, setConnected] = useState<boolean>()
  const [themeMode, setThemeMode] = useState<ThemeMode>(readThemeMode)
  const activePage = navigation.find((item) => item.path === location.pathname)?.title ?? 'AI Studio'

  useEffect(() => {
    try {
      window.localStorage.setItem(themeStorageKey, themeMode)
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const resolved = themeMode === 'auto' ? (media.matches ? 'light' : 'dark') : themeMode
      document.documentElement.dataset.theme = resolved
      document.documentElement.style.colorScheme = resolved
    }
    apply()
    if (themeMode !== 'auto') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [themeMode])

  useEffect(() => {
    let active = true
    const check = () => void api('/health').then(() => active && setConnected(true), () => active && setConnected(false))
    check()
    const timer = window.setInterval(check, 15_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  return <div className="workspace">
    <aside className="sidebar">
      <NavLink to="/" className="brand" aria-label="Trang chủ Kanji AI Studio">
        <span lang="ja" className="brand-mark">漢</span>
        <span className="brand-name">Kanji AI Studio<small>LOCAL VIDEO STUDIO</small></span>
      </NavLink>
      <nav aria-label="Workspace">
        {navigation.map(({ path, title, icon: Icon }) => <NavLink key={path} to={path} aria-label={title} end={path === '/'}>
          <Icon size={19} strokeWidth={1.75} aria-hidden /><span>{title}</span>
        </NavLink>)}
      </nav>
      <a className="sidebar-footer sidebar-download" href="/api/desktop/exe" download="KanjiAIStudio.exe"
        title="Tải KanjiAIStudio.exe để chạy nhanh trên Windows không cần mở code" aria-label="Tải bản Windows (.exe)">
        <Download size={18} strokeWidth={1.75} aria-hidden />
        <div><strong>Tải bản Windows (.exe)</strong><small>Chạy ngay không cần mở code</small></div>
      </a>
    </aside>
    <div className="workspace-main">
      <header className="topbar">
        <div className="breadcrumbs"><span>Workspace</span><ChevronRight size={13} aria-hidden /><strong>{activePage}</strong></div>
        <div className="topbar-actions">
          <div className="theme-switch" role="group" aria-label="Chế độ giao diện">
            {themeOptions.map(({ mode, label, icon: Icon }) => (
              <button key={mode} type="button" className={'theme-option' + (themeMode === mode ? ' active' : '')}
                aria-pressed={themeMode === mode} title={'Giao diện: ' + label} onClick={() => setThemeMode(mode)}>
                <Icon size={13} aria-hidden /><span>{label}</span>
              </button>
            ))}
          </div>
          <div className={'connection ' + (connected ? 'online' : connected === false ? 'offline' : '')} role="status">
            <span className="status-dot" />{connected ? 'Backend online' : connected === false ? 'Backend offline' : 'Đang kết nối'}
          </div>
        </div>
      </header>
      <main className="page">
        <Suspense fallback={<p className="muted" role="status">Đang tải trang…</p>}>
          <Routes>
            <Route path="/" element={<StudioPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/kanji" element={<KanjiPage />} />
            <Route path="/audio" element={<AudioPage />} />
            <Route path="/queue" element={<QueuePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<StudioPage />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  </div>
}

export default function App() {
  return <BrowserRouter><Workspace /></BrowserRouter>
}

