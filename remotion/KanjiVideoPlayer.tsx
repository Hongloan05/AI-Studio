import { Player } from '@remotion/player'
import type { VideoProps } from '../shared/contracts'
import { quizDimensions } from '../shared/video-metadata'
import { KanjiQuizVideo } from './KanjiQuizVideo'

export function KanjiVideoPlayer({ video, className }: { video: VideoProps; className?: string }) {
  if (!video.scenes.length) return null
  const { fps, width, height, durationInFrames } = quizDimensions(video)
  return <Player component={KanjiQuizVideo} inputProps={{ ...video }} durationInFrames={durationInFrames}
    fps={fps} compositionWidth={width} compositionHeight={height} controls
    numberOfSharedAudioTags={16} className={className} style={{ width: '100%', maxHeight: '75vh' }} />
}
