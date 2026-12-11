import { lazy, Suspense } from 'react'
import type { VideoProps } from '../../shared/contracts'

const Player = lazy(() => import('../../remotion/KanjiVideoPlayer').then(({ KanjiVideoPlayer }) => ({ default: KanjiVideoPlayer })))

export function PreviewPlayer({ video }: { video: VideoProps }) {
  return <Suspense fallback={<p className="muted" role="status">Đang tải Remotion Player…</p>}>
    <Player video={video} className="remotion-player" />
  </Suspense>
}

