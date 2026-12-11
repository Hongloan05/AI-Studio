import type {PromptConfig} from '../../shared/contracts.ts'

const JapaneseLetters = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々〆～]+'
const listSeparator = '[\\s,、，;；]+'
const wordList = new RegExp(`${JapaneseLetters}(?:${listSeparator}${JapaneseLetters})*`, 'gu')
const divideWords = new RegExp(listSeparator, 'u')
const filler = /(?<![\p{L}\p{N}])(?:based on(?: the)?(?: following)?|dựa trên|danh sách(?: từ)?(?: sau)?|list từ(?: sau)?|word list|các từ(?: sau)?|từ sau|using|with|from|gồm|với|từ|the following(?: words)?|please|hãy|tạo|chạy|làm|make|generate|create|render|một|one|a|videos?|kanji|quiz|trắc nghiệm|tiếng nhật|japanese|và|and)(?![\p{L}\p{N}])/giu
const sectionFiller = /(?<![\p{L}\p{N}])(?:yêu cầu|chữ|là|các|gồm|chứa|có|phần|nội dung)(?![\p{L}\p{N}])/giu
const videoSectionHeader = /(?<![\p{L}\p{N}])video(?:\s+(?:số\s*|thứ\s*)?\d+(?![\p{L}\p{N}])(?!\s*(?:câu|từ|words?|questions?|giây|seconds?|secs?|s|đáp án|lựa chọn|options?|choices?|videos?|fps)(?![\p{L}\p{N}]))|\s*(?=[:=]|\s+(?:là|gồm|chứa)(?![\p{L}\p{N}])))/giu

function extractSectionWords(chunk: string) {
  const matches = [...chunk.matchAll(wordList)]
  if (matches.length !== 1) return null
  const [wordsText] = matches[0]
  const stripped = chunk.replace(wordsText, ' ')
    .replace(filler, '')
    .replace(sectionFiller, '')
    .replace(/[\s,，、.;；:!?…"'“”‘’[\]()=]+/gu, '')
  if (stripped) return null
  const words = wordsText.split(divideWords).filter(Boolean)
  return words.length ? words : null
}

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

  const countdown = take(/(?:(?:thời\s*(?:gian|lượng)\s*)?(?:đếm\s*ngược|countdown(?:\s*(?:time|duration))?)|kéo\s*dài|dài|lasts?|lasting)\s*(?:là|bằng|[:=])?\s*(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)(?![\p{L}\p{N}])/iu)
    ?? take(/(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)\s*(?:đếm\s*ngược|countdown)/iu)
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

  const sectionHeaders = [...rest.matchAll(videoSectionHeader)]
  if (sectionHeaders.length > 0) {
    const preamble = rest.slice(0, sectionHeaders[0].index)
      .replace(filler, '')
      .replace(sectionFiller, '')
      .replace(/[\s,，、.;；:!?…"'“”‘’[\]()]+/gu, '')
    if (preamble) return null
    if (videos && sectionHeaders.length !== config.videoCount) return null
    const allWords: string[] = []
    const counts: number[] = []
    for (let i = 0; i < sectionHeaders.length; i++) {
      const start = sectionHeaders[i].index! + sectionHeaders[i][0].length
      const end = i + 1 < sectionHeaders.length ? sectionHeaders[i + 1].index! : rest.length
      const words = extractSectionWords(rest.slice(start, end))
      if (!words) return null
      allWords.push(...words)
      counts.push(words.length)
    }
    config.videoCount = sectionHeaders.length
    config.words = allWords
    if (sectionHeaders.length > 1) config.videoQuestionCounts = counts
    return config
  }

  const wordCount = take(/(?:(?:(?:chọn|lấy|select|pick)\s+)?(?:ngẫu\s*nhiên|randomly)\s+|(?:chọn|lấy|select|pick)\s+)?(\d+)\s*(?:từ(?:\s+kanji)?|câu(?:\s*hỏi)?|(?:kanji\s+)?words?|questions?)(?:\s+(?:ngẫu\s*nhiên|randomly))?(?![\p{L}\p{N}])/iu)
  if (wordCount) config.randomWordCount = Number(wordCount[1])

  if (config.countdownSeconds === undefined && config.secondsPerQuestion === undefined) {
    const duration = take(/(\d+(?:[.,]\d+)?)\s*(?:giây|seconds?|secs?|s)(?![\p{L}\p{N}])/iu)
    if (duration) config.countdownSeconds = Number(duration[1].replace(',', '.'))
  }

  const matches = [...rest.matchAll(wordList)]
  if (matches.length > 1) return null
  if (matches.length === 1) {
    const [words] = matches[0]
    config.words = words.split(divideWords).filter(Boolean)
    rest = rest.replace(words, ' ')
  }

  if (!config.words?.length && !config.lesson && !config.randomWordCount && !config.questionsPerVideo) return null
  if (rest.replace(/(?:bỏ qua (?:các )?phần tử rỗng|skip empty (?:items|entries))/giu, ' ')
    .replace(filler, '').replace(/[\s,，、.;；:!?…"'“”‘’[\]()]+/gu, '')) return null
  return config
}
