import assert from 'node:assert/strict'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {deflateSync} from 'node:zlib'
import {runFfmpeg} from '../server/render/ffmpeg.ts'
import {buildFastConcatManifest, isValidLayout, sceneFrameSegments, shouldRenderFastVideo} from '../server/render/fast-video.ts'
import {buildConcatManifest, planSparseFrames, shouldRenderSparseVideo} from '../server/render/sparse-video.ts'
import {defaultTheme} from '../shared/contracts.ts'
import type {VideoProps} from '../shared/contracts.ts'

test('sparse capture keeps reveal frames and maps holds without crossing scene boundaries', () => {
  const plan = planSparseFrames([{durationFrames: 5, revealFrame: 2}, {durationFrames: 3, revealFrame: 1}])
  assert.deepEqual(plan.frames, [0, 1, 2, 5, 6])
  assert.deepEqual(plan.holds, [
    {sourceFrame: 2, firstFrame: 3, endFrame: 5},
    {sourceFrame: 6, firstFrame: 7, endFrame: 8},
  ])
  assert.equal(plan.totalFrames, 8)
})

test('five 10-second scenes retain 1500 frames and only need 755 browser captures', () => {
  const scenes = Array.from({length: 5}, () => ({durationFrames: 300, revealFrame: 150}))
  const plan = planSparseFrames(scenes)
  assert.equal(plan.frames.length, 755)
  assert.equal(plan.totalFrames, 1500)
  assert.deepEqual(plan.holds.at(-1), {sourceFrame: 1350, firstFrame: 1351, endFrame: 1500})
  assert.equal(shouldRenderSparseVideo({config: {fps: 30, theme: {backgroundImage: ''}}, scenes}), true)
})

test('last-frame reveals have no hold and invalid timelines are rejected', () => {
  assert.deepEqual(planSparseFrames([{durationFrames: 3, revealFrame: 2}]), {frames: [0, 1, 2], holds: [], totalFrames: 3})
  assert.throws(() => planSparseFrames([{durationFrames: 3, revealFrame: 3}]), /Timeline không hợp lệ/)
  assert.throws(() => planSparseFrames([{durationFrames: 3, revealFrame: -1}]), /Timeline không hợp lệ/)
})

test('static prefix ends at the countdown start and never replaces a reveal frame', () => {
  const scene = {durationFrames: 8, countdownStartFrame: 3, revealFrame: 5, strokes: [{character: '森', paths: ['M0 0L1 1']}]}
  assert.deepEqual(planSparseFrames([scene], false), {
    frames: [0, 4, 5], totalFrames: 8,
    holds: [{sourceFrame: 0, firstFrame: 1, endFrame: 4}, {sourceFrame: 5, firstFrame: 6, endFrame: 8}],
  })
  assert.deepEqual(planSparseFrames([{...scene, strokes: []}]).frames, [0, 4, 5])
  assert.deepEqual(planSparseFrames([scene]).frames, [0, 1, 2, 3, 4, 5])
  assert.deepEqual(planSparseFrames([{...scene, countdownStartFrame: 5}], false).frames, [0, 5])
})

test('renderMedia stays available for negligible holds, uploaded backgrounds, and large timelines', () => {
  const config = {fps: 30, theme: {backgroundImage: ''}}
  assert.equal(shouldRenderSparseVideo({config, scenes: [{durationFrames: 300, revealFrame: 285}]}), false)
  assert.equal(shouldRenderSparseVideo({config: {...config, theme: {backgroundImage: '/api/assets/custom.webp'}},
    scenes: [{durationFrames: 300, revealFrame: 150}]}), false)
  assert.equal(shouldRenderSparseVideo({config: {...config, theme: {backgroundImage: '/api/assets/still.jpg'}},
    scenes: [{durationFrames: 300, revealFrame: 150}]}), true)
  assert.equal(shouldRenderSparseVideo({config, scenes: Array.from({length: 200}, () => ({durationFrames: 3600, revealFrame: 150}))}), false)
})

test('concat manifest preserves exact frame durations and fast mode enables static countdown optimization', () => {
  const plan = planSparseFrames([{durationFrames: 8, countdownStartFrame: 3, revealFrame: 5, strokes: []}], false)
  const sparseManifest = buildConcatManifest(frame => `capture-${frame}.jpeg`, plan.frames, plan.holds, 30)
  assert.match(sparseManifest, /file 'capture-0\.jpeg'\nduration 0\.133333333/)
  assert.match(sparseManifest, /file 'capture-4\.jpeg'\nduration 0\.033333333/)
  assert.match(sparseManifest, /file 'capture-5\.jpeg'\nduration 0\.100000000/)

  const seg = sceneFrameSegments({durationFrames: 300, countdownStartFrame: 45, revealFrame: 195}, 0)
  assert.equal(seg.prefixHold, 46)
  assert.equal(seg.countdownFrames.length, 149)
  assert.equal(seg.suffixHold, 105)

  const fastManifest = buildFastConcatManifest([{durationFrames: 300, countdownStartFrame: 45, revealFrame: 195}], 30)
  assert.match(fastManifest, /file 'base_0\.jpg'\nduration 1\.533333333/)
  assert.match(fastManifest, /file 'cd_0_46\.jpg'\nduration 0\.033333333/)
  assert.match(fastManifest, /file 'reveal_0\.jpg'\nduration 3\.500000000/)

  const video: VideoProps = {
    config: {
      videoCount: 1, words: ['森'], secondsPerQuestion: 10, countdownSeconds: 5, optionsCount: 3,
      questionText: 'これはなんですか？', strokeAnimation: false, answerVoice: false, voiceEnabled: false,
      theme: defaultTheme, resolution: {width: 1080, height: 1920}, fps: 30, removeDuplicates: false, outputFileName: 'test',
    },
    scenes: [{
      question: {id: 'q1', word: {id: 'w1', kanji: '森', reading: 'もり', meaning: 'Rừng', characters: ['森']}, options: ['もり', 'しま', 'あつい'], correctIndex: 0, needsReview: false},
      strokes: [], durationFrames: 300, countdownStartFrame: 45, revealFrame: 195,
    }],
  }
  assert.equal(shouldRenderFastVideo(video), true)
  assert.equal(shouldRenderFastVideo({
    ...video,
    config: {...video.config, strokeAnimation: true},
    scenes: [{...video.scenes[0], strokes: [{character: '森', paths: ['M0 0L1 1']}]}],
  }), false)
  assert.equal(shouldRenderFastVideo({
    ...video,
    config: {
      ...video.config,
      theme: {
        ...video.config.theme,
        logoImage: '/api/assets/' + 'a'.repeat(64) + '.png',
        logoPosition: 'custom',
        logoX: 5,
        logoY: 27,
        logoSize: 18,
      },
    },
  }), true)
  assert.equal(shouldRenderFastVideo({
    ...video,
    config: {
      ...video.config,
      theme: {
        ...video.config.theme,
        elements: {
          ...video.config.theme.elements,
          countdown: { x: 0, y: 0, scale: 100, visible: false },
        },
      },
    },
  }), false)
})

function pngChunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  let crc = 0xffffffff
  for (const byte of Buffer.concat([tag, data])) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0)
  return Buffer.concat([len, tag, data, crcBuf])
}

function solidPng(width: number, height: number, rgb: [number, number, number]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = rgb[0]
    row[1 + x * 3 + 1] = rgb[1]
    row[1 + x * 3 + 2] = rgb[2]
  }
  const raw = Buffer.concat(Array.from({length: height}, () => row))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

test('isValidLayout rejects offscreen portal coordinates and accepts viewport-relative bounds', () => {
  const valid = {
    sceneIndex: 0,
    box: {x: 91.8, y: 386.7, width: 896.4, height: 104.2},
    bar: {x: 91.8, y: 431.8, width: 729.5, height: 13.9, radius: 21},
    ring: {x: 884.0, y: 386.7, width: 104.2, height: 104.2},
    fontSize: 42,
    fontWeight: '800',
  }
  assert.equal(isValidLayout(valid, 1080, 1920), true)
  assert.equal(isValidLayout({...valid, box: {x: 0, y: -999612, width: 233, height: 104}}, 1080, 1920), false)
  assert.equal(isValidLayout({...valid, ring: {x: 0, y: -50, width: 104, height: 104}}, 1080, 1920), false)
  assert.equal(isValidLayout({...valid, bar: {x: 900, y: 400, width: 300, height: 14, radius: 21}}, 1080, 1920), false)
})

test('buildFastConcatManifest encodes changing countdown frames across time in FFmpeg output', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kanji-concat-test-'))
  const {signal} = new AbortController()
  try {
    const frames: Array<[string, [number, number, number]]> = [
      ['base_0.jpg', [220, 40, 40]],
      ['cd_0_5.jpg', [40, 180, 40]],
      ['cd_0_6.jpg', [40, 80, 220]],
      ['reveal_0.jpg', [240, 220, 40]],
    ]
    for (const [name, rgb] of frames) {
      const pngPath = path.join(dir, `${name}.png`)
      await writeFile(pngPath, solidPng(64, 64, rgb))
      await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', pngPath, path.join(dir, name)], signal)
    }
    const scenes = [{durationFrames: 12, countdownStartFrame: 4, revealFrame: 7}]
    const concatPath = path.join(dir, 'concat.txt')
    await writeFile(concatPath, buildFastConcatManifest(scenes, 30))
    const outPath = path.join(dir, 'out.mp4')
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concatPath,
      '-fps_mode', 'cfr', '-r', '30', '-frames:v', '12',
      '-an', '-c:v', 'libx264', '-preset', 'superfast', '-crf', '18', '-pix_fmt', 'yuv420p', outPath,
    ], signal)
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y', '-i', outPath, path.join(dir, 'decoded-%02d.png'),
    ], signal)
    const f1 = await readFile(path.join(dir, 'decoded-01.png'))
    const f6 = await readFile(path.join(dir, 'decoded-06.png'))
    const f7 = await readFile(path.join(dir, 'decoded-07.png'))
    const f8 = await readFile(path.join(dir, 'decoded-08.png'))
    assert.equal(f1.equals(f6), false)
    assert.equal(f6.equals(f7), false)
    assert.equal(f7.equals(f8), false)
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
})
