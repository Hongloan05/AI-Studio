import type {PromptConfig} from '../../shared/contracts.ts'

const JapaneseLetters = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々〆～]+'
const listSeparator = '[\\s,、，;；]+'
const wordList = new RegExp(`${JapaneseLetters}(?:${listSeparator}${JapaneseLetters})*`, 'gu')
const divideWords = new RegExp(listSeparator, 'u')
const filler = /(?<![\p{L}\p{N}])(?:based on(?: the)?(?: following)?|dựa trên|danh sách(?: từ)?(?: sau)?|list từ(?: sau)?|word list|các từ(?: sau)?|từ sau|using|with|from|gồm|với|từ|the following(?: words)?|please|hãy|tạo|chạy|làm|make|generate|create|render|một|one|a|videos?|kanji|quiz|trắc nghiệm|tiếng nhật|japanese|và|and)(?![\p{L}\p{N}])/giu

export function parseLocalPrompt(prompt: string): Partial<PromptConfig> | null {
  let rest = prompt.normalize('NFC').trim()
  if (!rest) return null
  const config: Partial<PromptConfig> = {videoCount: 1, words: []}

  function take(pattern: RegExp) {
    const match = pattern.exec(rest)
    if (match) rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`
    return match
  }

  const secondsPerQuestion = take(/(?:mỗi câu(?: hỏi)?(?: kéo dài)?|(?:duration )?per question)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)(?![\p{L}\p{N}])/iu)
    ?? take(/(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)\s*(?:mỗi câu(?: hỏi)?|per question)/iu)
  if (secondsPerQuestion) config.secondsPerQuestion = Number(secondsPerQuestion[1].replace(',', '.'))

  const countdown = take(/(?:đếm ngược|countdown)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)(?![\p{L}\p{N}])/iu)
    ?? take(/(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)\s*(?:đếm ngược|countdown)/iu)
  if (countdown) config.countdownSeconds = Number(countdown[1].replace(',', '.'))

  const perVideo = take(/mỗi video\s*(\d+)\s*câu(?: hỏi)?/iu)
    ?? take(/(\d+)\s*questions?\s*(?:per|in each)\s*video/iu)
  if (perVideo) config.questionsPerVideo = Number(perVideo[1])

  const videos = take(/(\d+)\s*videos?(?![\p{L}\p{N}])/iu)
  if (videos) config.videoCount = Number(videos[1])

  const options = take(/(\d+)\s*(?:đáp án|lựa chọn|options?|choices?)(?![\p{L}\p{N}])/iu)
  if (options) config.optionsCount = Number(options[1])

  const lesson = take(/(?:bài(?: học)?|lesson)\s*(\d+)(?![\p{L}\p{N}])/iu)
  if (lesson) config.lesson = Number(lesson[1])

  const wordCount = take(/(\d+)\s*(?:từ(?:\s+kanji)?|(?:kanji\s+)?words?)(?:\s+(?:ngẫu nhiên|randomly))?(?![\p{L}\p{N}])/iu)
    ?? take(/(?:chọn|lấy|select|pick)\s*(?:ngẫu nhiên|randomly)\s*(\d+)\s*(?:từ|words?)/iu)
  if (wordCount) config.randomWordCount = Number(wordCount[1])

  const resolution = take(/(?:(?:resolution|độ phân giải)\s*[:=]?\s*)?(\d+)\s*[×x]\s*(\d+)/iu)
  if (resolution) config.resolution = {width: Number(resolution[1]), height: Number(resolution[2])}
  const fps = take(/(\d+)\s*fps\b/iu)
  if (fps) config.fps = Number(fps[1])

  const filename = take(/(?:tên (?:tệp|file)|output (?:file )?name|filename)\s*[:=]?\s*[“"]([^”"]+)[”"]/iu)
  if (filename) config.outputFileName = filename[1]
  const question = take(/(?:câu hỏi|question(?: text)?)\s*[:=]?\s*[“"]([^”"]+)[”"]/iu)
  if (question) config.questionText = question[1]
  const color = take(/(?:màu nền|background(?: color)?)\s*[:=]?\s*(#[0-9a-f]{6})(?![\p{L}\p{N}])/iu)
  if (color) config.backgroundColor = color[1]

  if (take(/(?:không (?:bỏ|loại bỏ|xóa) từ trùng(?: lặp)?|giữ (?:nguyên )?(?:từ )?trùng(?: lặp)?|keep duplicates)/iu)) {
    config.removeDuplicates = false
  } else if (take(/(?:(?:bỏ|loại bỏ|xóa) (?:từ )?trùng(?: lặp)?|(?:remove|drop) duplicates|deduplicate)/iu)) {
    config.removeDuplicates = true
  }
  if (take(/(?:tắt|không cần|không dùng|disable|without|no)\s+(?:nét viết|(?:animation )?nét viết|stroke animation)/iu)) {
    config.strokeAnimation = false
  } else if (take(/(?:bật|hiện|dùng|enable|with|show)\s+(?:nét viết|(?:animation )?nét viết|stroke animation)/iu)) {
    config.strokeAnimation = true
  }
  if (take(/(?:tắt|không cần|không dùng|disable|without|no)\s+(?:giọng đọc đáp án|đọc đáp án|answer voice)/iu)) {
    config.answerVoice = false
  }
  if (take(/(?:tắt|không cần|không dùng|disable|without|no)\s+(?:giọng đọc|voice(?:over)?|audio)/iu)) {
    config.voiceEnabled = false
  }

  const matches = [...rest.matchAll(wordList)]
  if (matches.length > 1) return null
  if (matches.length === 1) {
    const [words] = matches[0]
    config.words = words.split(divideWords).filter(Boolean)
    rest = rest.replace(words, ' ')
  }

  if (!config.words?.length && !config.lesson && !config.randomWordCount) return null
  if (rest.replace(/(?:bỏ qua (?:các )?phần tử rỗng|skip empty (?:items|entries))/giu, ' ')
    .replace(filler, '').replace(/[\s,，、.;；:!?…"'“”‘’[\]()]+/gu, '')) return null
  return config
}
