import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildFastConcatManifest, sceneFrameSegments, shouldRenderFastVideo} from '../server/render/fast-video.ts'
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
})
