import { Composition, registerRoot } from 'remotion'
import { defaultTheme } from '../shared/contracts'
import type { VideoProps } from '../shared/contracts'
import { quizCompositionId, quizDimensions } from '../shared/video-metadata'
import { KanjiQuizVideo } from './KanjiQuizVideo'

const defaultProps: VideoProps = {
  config: {
    videoCount: 1, words: [], secondsPerQuestion: 10, countdownSeconds: 5, optionsCount: 3,
    questionText: 'これはなんですか？', strokeAnimation: false, voiceEnabled: false, answerVoice: false,
    resolution: { width: 1080, height: 1920 }, fps: 30, removeDuplicates: false,
    outputFileName: 'Kanji_Quiz', theme: defaultTheme,
  },
  scenes: [],
}

export function Root() {
  return <Composition id={quizCompositionId} component={KanjiQuizVideo} {...quizDimensions(defaultProps)}
    defaultProps={{ ...defaultProps }} calculateMetadata={({ props }) => quizDimensions(props)} />
}

registerRoot(Root)
