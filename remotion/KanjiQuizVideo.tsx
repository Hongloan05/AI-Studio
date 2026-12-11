import { AbsoluteFill, Html5Audio, Sequence } from 'remotion'
import type { VideoProps } from '../shared/contracts'
import { QuestionScene } from './QuestionScene'
import { mediaSource } from './media-source'
import { useJapaneseFont } from './use-japanese-font'

export function KanjiQuizVideo({ config, scenes }: VideoProps) {
  useJapaneseFont()
  let startFrame = 0
  const starts: number[] = []
  for (const scene of scenes) {
    starts.push(startFrame)
    startFrame += scene.durationFrames
  }
  return <AbsoluteFill>
    {config.theme.backgroundMusic && <Html5Audio src={mediaSource(config.theme.backgroundMusic)} loop volume={config.theme.musicVolume} />}
    {scenes.map((scene, index) => (
      <Sequence key={`${scene.question.id}-${index}`} name={scene.question.word.kanji} from={starts[index]} durationInFrames={scene.durationFrames}>
        <QuestionScene scene={scene} config={config} number={index + 1} total={scenes.length} />
      </Sequence>
    ))}
  </AbsoluteFill>
}
