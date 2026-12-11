import {z} from 'zod'

export const defaultCountdownSound = '/sfx/countdown-tick.wav'
export const defaultCorrectSound = '/sfx/correct-ting.wav'
export const assetUrlSchema = z.string().regex(/^(?:\/api\/assets\/[a-f0-9]{64}\.(?:png|jpg|jpeg|webp|mp3|wav|ogg))?$/)
export const soundAssetUrlSchema = z.string().regex(/^(?:\/api\/assets\/[a-f0-9]{64}\.(?:mp3|wav|ogg)|\/sfx\/[a-z0-9-]+\.(?:mp3|wav|ogg))?$/)
const color = z.string().regex(/^#[\da-f]{6}$/i)
const volume = z.number().min(0).max(1)

export const themeSchema = z.object({
  backgroundColor: color, primaryColor: color, correctColor: color, textColor: color,
  strokeColor: color, strokeWidth: z.number().min(1).max(12),
  fontFamily: z.string().min(1).max(100), fontSize: z.number().min(50).max(180),
  countdownStyle: z.enum(['bar', 'ring', 'both']), layout: z.enum(['classic', 'compact']).default('classic'),
  showMeaning: z.boolean(), watermark: z.string().max(120),
  backgroundImage: assetUrlSchema, backgroundMusic: soundAssetUrlSchema, countdownSound: soundAssetUrlSchema,
  correctSound: soundAssetUrlSchema, musicVolume: volume, questionVolume: volume,
  answerVolume: volume, effectVolume: volume,
})
export type Theme = z.infer<typeof themeSchema>

export const defaultTheme: Theme = {
  backgroundColor: '#f1eafe', primaryColor: '#703bd4', correctColor: '#166534', textColor: '#292235',
  strokeColor: '#473177', strokeWidth: 3.5, fontFamily: 'Noto Sans JP', fontSize: 100,
  countdownStyle: 'both', layout: 'classic', showMeaning: false, watermark: 'Kanji AI Studio',
  backgroundImage: '', backgroundMusic: '', countdownSound: defaultCountdownSound, correctSound: defaultCorrectSound,
  musicVolume: 0.15, questionVolume: 1, answerVolume: 1, effectVolume: 0.4,
}
const dimension = z.number().int().min(240).max(2160).multipleOf(2)
const resolution = z.object({width: dimension, height: dimension})
const words = z.array(z.string().trim().max(30).regex(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆～]+$|^$/u)).max(200)
const seconds = z.number().min(3).max(120)
const countdown = z.number().min(1).max(60)
const options = z.number().int().min(2).max(4)
const fps = z.number().int().min(12).max(60)
const questionText = z.string().trim().min(1).max(200)

export const promptConfigSchema = z.object({
  videoCount: z.number().int().min(1).max(20), words,
  videoQuestionCounts: z.array(z.number().int().min(1).max(200)).max(20).optional(),
  lesson: z.number().int().positive().max(999).optional(),
  randomWordCount: z.number().int().min(1).max(200).optional(),
  questionsPerVideo: z.number().int().min(1).max(200).optional(),
  secondsPerQuestion: seconds, countdownSeconds: countdown, optionsCount: options, questionText,
  strokeAnimation: z.boolean(), answerVoice: z.boolean(), voiceEnabled: z.boolean(),
  backgroundColor: color.optional(), theme: themeSchema, resolution, fps, removeDuplicates: z.boolean(),
  outputFileName: z.string().trim().min(1).max(100),
})
export type PromptConfig = z.infer<typeof promptConfigSchema>

export const settingsSchema = z.object({
  hasApiKey: z.boolean(), textModel: z.string().max(100), ttsModel: z.string().max(100),
  voice: z.string().regex(/^[A-Za-z][A-Za-z0-9 -]{0,39}$/), voiceInstruction: z.string().max(2000),
  questionText, secondsPerQuestion: seconds, countdownSeconds: countdown, optionsCount: options, resolution, fps,
  voiceEnabled: z.boolean(), answerVoice: z.boolean(), answerSuffix: z.boolean(), answerRepeat: z.number().int().min(1).max(4),
  audioCacheEnabled: z.boolean(), strokeAnimation: z.boolean(),
  renderConcurrency: z.number().int().min(1).max(3), outputDirectory: z.string().trim().min(1).max(500),
  theme: themeSchema,
})
export type Settings = z.infer<typeof settingsSchema>

export const hiraganaSchema = z.string().trim().min(1).max(100).regex(/^[\p{Script=Hiragana}ー]+$/u)
export const kanjiEntrySchema = z.object({
  id: z.string().min(1).max(100), lesson: z.number().int().positive().max(999).optional(),
  kanji: words.element.min(1), reading: hiraganaSchema, meaning: z.string().max(400),
  characters: z.array(z.string().min(1).max(4)).max(30),
  strokeCount: z.number().int().positive().optional(), alternateReadings: z.array(hiraganaSchema).max(20).optional(),
})
export type KanjiEntry = z.infer<typeof kanjiEntrySchema>

export const quizQuestionSchema = z.object({
  id: z.string().min(1).max(100), word: kanjiEntrySchema, options: z.array(hiraganaSchema).min(2).max(4),
  correctIndex: z.number().int().min(0).max(3), needsReview: z.boolean(), warning: z.string().max(500).optional(),
})
export type QuizQuestion = z.infer<typeof quizQuestionSchema>
export const analysisSchema = z.object({
  config: promptConfigSchema, questions: z.array(quizQuestionSchema).min(1).max(200),
  warnings: z.array(z.string().max(500)).max(400),
})
export type Analysis = z.infer<typeof analysisSchema>

export interface StrokeCharacter { character: string; paths: string[] }
export interface Scene {
  question: QuizQuestion
  strokes: StrokeCharacter[]
  durationFrames: number
  countdownStartFrame: number
  revealFrame: number
  questionAudio?: string
  answerAudio?: string
}
export type VideoProps = { config: PromptConfig; scenes: Scene[] }

export const templateSchema = z.object({
  id: z.string().min(1).max(80), name: z.string().trim().min(1).max(80),
  theme: themeSchema, strokeAnimation: z.boolean().optional(),
})
export type Template = z.infer<typeof templateSchema>
export interface AudioEntry {id: string; text: string; kind: 'question' | 'answer'; duration: number; url: string}
