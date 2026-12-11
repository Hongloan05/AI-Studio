import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseKanjiImport} from '../server/kanji/library.ts'
import {parseLocalPrompt} from '../server/kanji/prompt.ts'
import {createQuiz} from '../server/kanji/quiz.ts'
import {extractReferenceLibrary} from '../server/kanji/reference.ts'
import {loadStrokes} from '../server/kanji/strokes.ts'

test('parses explicit lists in order and preserves duplicate questions', () => {
  const config = parseLocalPrompt('Chạy video với mỗi câu hỏi kéo dài 10s dựa trên list từ sau: 森, 島, 自然, ,暑い, 暑い')
  assert.deepEqual(config, {
    videoCount: 1, words: ['森', '島', '自然', '暑い', '暑い'], secondsPerQuestion: 10,
  })
  assert.equal(parseLocalPrompt('Tạo video từ 森, 島, 自然, mỗi câu 12s')?.secondsPerQuestion, 12)
})

test('parses an explicit video split and a library sample size', () => {
  assert.deepEqual(parseLocalPrompt('Tạo 2 video từ 森, 島, 自然, 暑い, mỗi video 2 câu, mỗi câu 10s'), {
    videoCount: 2, words: ['森', '島', '自然', '暑い'], questionsPerVideo: 2, secondsPerQuestion: 10,
  })
  assert.deepEqual(parseLocalPrompt('Tạo 3 video từ 30 từ Kanji, mỗi video 10 câu hỏi.'), {
    videoCount: 3, words: [], randomWordCount: 30, questionsPerVideo: 10,
  })
})

test('parses common English settings and defers unsupported instructions to Gemini', () => {
  assert.deepEqual(parseLocalPrompt('Create a video from 森, 森, 島, 10s per question, remove duplicates, countdown 4 seconds, no voice'), {
    videoCount: 1, words: ['森', '森', '島'], secondsPerQuestion: 10, removeDuplicates: true,
    countdownSeconds: 4, voiceEnabled: false,
  })
  assert.deepEqual(parseLocalPrompt('tạo video với 1 câu kéo dài 10s'), {
    videoCount: 1, words: [], randomWordCount: 1, countdownSeconds: 10,
  })
  assert.deepEqual(parseLocalPrompt('tạo video với 3 câu kéo dài 15 giây'), {
    videoCount: 1, words: [], randomWordCount: 3, countdownSeconds: 15,
  })
  assert.deepEqual(parseLocalPrompt('tạo video 2 câu 8s'), {
    videoCount: 1, words: [], randomWordCount: 2, countdownSeconds: 8,
  })
  assert.deepEqual(parseLocalPrompt('yêu cầu tạo 2 video với video 1: là chữ 森, 島, video là chữ 自然'), {
    videoCount: 2, words: ['森', '島', '自然'], videoQuestionCounts: [2, 1],
  })
  assert.deepEqual(parseLocalPrompt('tạo 3 video với video 1 là 森, video 2 là 島, 自然, video là 暑い kéo dài 8s'), {
    videoCount: 3, words: ['森', '島', '自然', '暑い'], videoQuestionCounts: [1, 2, 1], countdownSeconds: 8,
  })
  assert.equal(parseLocalPrompt('Tạo video từ 森, tìm thêm vài từ có chủ đề thiên nhiên'), null)
})

test('extracts the supplied vocabulary and derives counts from local KanjiVG strokes', async () => {
  const rows = await extractReferenceLibrary()
  assert.equal(rows.length, 315)
  for (const [kanji, reading, strokeCount] of [['森', 'もり', 12], ['島', 'しま', 10], ['自然', 'しぜん', 18], ['暑い', 'あつい', 12]]) {
    const row = rows.find(entry => entry.kanji === kanji)
    assert.equal(row?.reading, reading)
    assert.equal(row?.strokeCount, strokeCount)
  }
  assert.equal(rows.find(entry => entry.kanji === '電子レンジ')?.reading, 'でんしれんじ')
})

test('loads every character in order and leaves kana outside the stroke animation', async () => {
  const nature = await loadStrokes('自然')
  assert.deepEqual(nature.map(character => [character.character, character.paths.length]), [['自', 6], ['然', 12]])
  const hot = await loadStrokes('暑い')
  assert.deepEqual(hot.map(character => [character.character, character.paths.length]), [['暑', 12], ['い', 0]])
})

test('makes unique choices and excludes alternative readings of the tested spelling', async () => {
  const rows = await extractReferenceLibrary()
  const forest = rows.find(entry => entry.kanji === '森')!
  const alternate = {...forest, id: 'alternate', reading: 'しん'}
  const candidate = {...alternate, id: 'candidate', kanji: '新', characters: ['新']}
  const question = createQuiz(forest, [alternate, candidate, ...rows], 4)
  assert.equal(new Set(question.options).size, 4)
  assert.equal(question.options[question.correctIndex], 'もり')
  assert.ok(!question.options.includes('しん'))
})

test('imports UTF-8 JSON, quoted CSV and bare or tab-delimited TXT', () => {
  assert.deepEqual(parseKanjiImport('json', '["森",{"kanji":"島","reading":"しま"}]'), [
    {kanji: '森'}, {kanji: '島', reading: 'しま', meaning: ''},
  ])
  const csv = parseKanjiImport('csv', '\uFEFFkanji,reading,meaning,lesson\r\n自然,しぜん,"Tự nhiên, thiên nhiên",5')
  assert.deepEqual(csv, [{kanji: '自然', reading: 'しぜん', meaning: 'Tự nhiên, thiên nhiên', lesson: 5}])
  assert.deepEqual(parseKanjiImport('txt', '森, 島\n暑い\tあつい\tNóng\t5'), [
    {kanji: '森'}, {kanji: '島'}, {kanji: '暑い', reading: 'あつい', meaning: 'Nóng', lesson: 5},
  ])
  assert.throws(() => parseKanjiImport('csv', '森,"もり"unexpected'))
})
