import { useEffect, useRef } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { AbsoluteFill, Html5Audio, Img, Sequence, getRemotionEnvironment, useCurrentFrame, useVideoConfig } from 'remotion'
import type { ElementLayout, PromptConfig, Scene } from '../shared/contracts'
import { sceneAudioCues } from '../shared/audio-timeline'
import { rectsOverlap, resolveElements } from '../shared/template-layout'
import { StrokeAnimation } from './StrokeAnimation'
import { mediaSource } from './media-source'

interface QuestionSceneProps {
  scene: Scene
  config: PromptConfig
  number: number
  total: number
}

interface CountdownRefs {
  box: RefObject<HTMLDivElement | null>
  bar: RefObject<HTMLDivElement | null>
  ring: RefObject<HTMLDivElement | null>
}

function Countdown({ progress, seconds, accent, style, boxStyle, refs }: {
  progress: number
  seconds: number
  accent: string
  style: string
  boxStyle: CSSProperties
  refs?: CountdownRefs
}) {
  return (
    <div
      ref={refs?.box}
      data-canvas-slot="countdown"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '7%',
        width: '100%',
        justifyContent: 'center',
        ...boxStyle,
      }}
    >
      {style !== 'ring' && (
        <div ref={refs?.bar} style={{ flex: 1, background: `${accent}22`, height: '0.33em', overflow: 'hidden', borderRadius: '0.5em' }}>
          <div style={{ width: `${progress * 100}%`, height: '100%', background: accent, borderRadius: 'inherit' }} />
        </div>
      )}
      <div ref={refs?.ring} style={{ position: 'relative', display: 'grid', placeItems: 'center', width: '2.48em', height: '2.48em', fontWeight: 800, color: accent }}>
        {style !== 'bar' && (
          <svg viewBox="0 0 100 100" aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%' }}>
            <circle cx={50} cy={50} r={43} fill="none" stroke={accent} strokeWidth={6} opacity={0.16} />
            <circle cx={50} cy={50} r={43} fill="none" stroke={accent} strokeWidth={6} pathLength={1} strokeLinecap="round"
              strokeDasharray={`${progress} 1`} transform="rotate(-90 50 50)" />
          </svg>
        )}
        <span>{seconds}</span>
      </div>
    </div>
  )
}

function elementTransformStyle(el: ElementLayout, width: number, height: number, scaleViaTransform = true): CSSProperties {
  const dx = (el.x / 100) * width
  const dy = (el.y / 100) * height
  const scale = el.scale / 100
  return {
    visibility: el.visible ? 'visible' : 'hidden',
    width: el.width ? `${el.width}%` : '100%',
    justifySelf: 'center',
    transform: scaleViaTransform
      ? `translate(${dx}px, ${dy}px) scale(${scale})`
      : `translate(${dx}px, ${dy}px)`,
    transformOrigin: 'center center',
  }
}

export function QuestionScene({ scene, config, number, total }: QuestionSceneProps) {
  const frame = useCurrentFrame()
  const { fps, width, height } = useVideoConfig()
  const { theme } = config
  const els = resolveElements(theme)
  const compact = theme.layout === 'compact'
  const isRevealed = frame >= scene.revealFrame
  const countdownFrames = Math.max(0, scene.revealFrame - scene.countdownStartFrame)
  const countdownRemaining = Math.min(countdownFrames, Math.max(0, scene.revealFrame - frame))
  const countdownProgress = countdownFrames ? countdownRemaining / countdownFrames : 0
  const size = Math.min(width / 1080, height / 1560)
  const textScale = theme.fontSize / 100
  const fontFamily = theme.fontFamily === 'Noto Sans JP' ? '"Kanji Studio Noto Sans JP"' : theme.fontFamily
  const characters = config.strokeAnimation && scene.strokes.length
    ? scene.strokes
    : Array.from(scene.question.word.kanji, character => ({ character, paths: [] }))
  const animatedWidth = Math.min(width * 0.76, height * 0.38, Math.max(1, characters.length) * height * 0.16)
  const questionLabel = theme.questionTextOverride?.trim() || config.questionText
  const headerLabel = theme.headerText ?? 'JAPANESE KANJI QUIZ'
  const showCounter = theme.showQuestionCounter !== false
  const countdownAccent = els.countdown.color ?? theme.primaryColor

  const rootRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const questionRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const ringRef = useRef<HTMLDivElement>(null)
  const kanjiRef = useRef<HTMLDivElement>(null)
  const optionsRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!getRemotionEnvironment().isRendering || frame !== 0 || !els.countdown.visible) return
    let logged = false
    const tryLogLayout = () => {
      if (logged) return true
      const rootEl = rootRef.current
      const boxEl = boxRef.current
      const ringEl = ringRef.current
      if (!rootEl || !boxEl || !ringEl) return false
      const rootRect = rootEl.getBoundingClientRect()
      if (rootRect.width < width * 0.25 || rootRect.height < height * 0.25) return false
      const scaleX = rootRect.width / width
      const scaleY = rootRect.height / height
      const rect = (el: HTMLElement) => {
        const r = el.getBoundingClientRect()
        return {
          x: (r.left - rootRect.left) / scaleX,
          y: (r.top - rootRect.top) / scaleY,
          width: r.width / scaleX,
          height: r.height / scaleY,
        }
      }
      const box = rect(boxEl)
      const ring = rect(ringEl)
      if (box.width <= 0 || box.height <= 0 || ring.width <= 0 || ring.height <= 0) return false
      if (box.x < -2 || box.y < -2 || box.x + box.width > width + 2 || box.y + box.height > height + 2) return false

      // Skip fast countdown canvas patching if user positioned countdown over another visible slot.
      const siblingChecks: Array<[boolean, HTMLElement | null]> = [
        [els.header.visible, headerRef.current],
        [els.question.visible, questionRef.current],
        [els.kanji.visible, kanjiRef.current],
        [els.options.visible, optionsRef.current],
        [els.footer.visible, footerRef.current],
      ]
      for (const [visible, sibling] of siblingChecks) {
        if (visible && sibling && rectsOverlap(box, rect(sibling), 2)) return false
      }

      const barEl = barRef.current
      const ringStyle = getComputedStyle(ringEl)
      const barRadius = barEl ? (parseFloat(getComputedStyle(barEl).borderTopLeftRadius) || 0) / scaleX : 0
      logged = true
      console.info('__KANJI_CD_RECT__:' + JSON.stringify({
        sceneIndex: number - 1,
        box,
        bar: barEl ? { ...rect(barEl), radius: barRadius } : null,
        ring,
        fontSize: (parseFloat(ringStyle.fontSize) || 42) / scaleY,
        fontWeight: ringStyle.fontWeight || '800',
      }))
      return true
    }

    if (tryLogLayout()) return
    const observer = typeof ResizeObserver !== 'undefined' && rootRef.current
      ? new ResizeObserver(() => {
          if (tryLogLayout()) observer?.disconnect()
        })
      : null
    if (observer && rootRef.current) observer.observe(rootRef.current)
    const rafId = requestAnimationFrame(() => {
      if (tryLogLayout()) observer?.disconnect()
    })
    return () => {
      observer?.disconnect()
      cancelAnimationFrame(rafId)
    }
  }, [els.countdown.visible, els.footer.visible, els.header.visible, els.kanji.visible, els.options.visible, els.question.visible, frame, height, number, width])

  const headerAlignJustify =
    !showCounter
      ? (els.header.align === 'left' ? 'flex-start' : els.header.align === 'right' ? 'flex-end' : 'space-between')
      : 'space-between'

  return (
    <AbsoluteFill
      ref={rootRef}
      style={{
        backgroundColor: theme.backgroundColor,
        color: theme.textColor,
        fontFamily: `${fontFamily}, "Kanji Studio Noto Sans JP", "Noto Sans JP", "Yu Gothic", Meiryo, sans-serif`,
        overflow: 'hidden',
      }}
    >
      {theme.backgroundImage && (
        <Img
          src={mediaSource(theme.backgroundImage)}
          alt=""
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0.3 }}
        />
      )}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(ellipse at 10% 15%, ${theme.primaryColor}1A, transparent 46%), radial-gradient(ellipse at 98% 82%, ${theme.primaryColor}26, transparent 38%)`,
        }}
      />
      {theme.logoImage && (
        <div aria-hidden="true" style={{ position: 'absolute', inset: '3.5%', pointerEvents: 'none', zIndex: 2 }}>
          <Img
            data-canvas-slot="logo"
            src={mediaSource(theme.logoImage)}
            alt=""
            style={{
              position: 'absolute',
              left: `${theme.logoX}%`,
              top: `${theme.logoY}%`,
              transform: `translate(-${theme.logoX}%, -${theme.logoY}%)`,
              width: `${theme.logoSize}%`,
              height: 'auto',
              maxHeight: `${Math.min(45, theme.logoSize * 1.5)}%`,
              objectFit: 'contain',
              opacity: theme.logoOpacity,
            }}
          />
        </div>
      )}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div
          style={{
            width: compact ? '79%' : '83%',
            maxWidth: height * 0.60,
            height: compact ? '76%' : '81%',
            display: 'grid',
            gridTemplateRows: 'auto auto auto minmax(0, 1fr) auto minmax(1.6em, auto)',
            gap: height * (compact ? 0.013 : 0.018),
            alignItems: 'center',
            fontSize: Math.min(42 * size * textScale, height / 38),
          }}
        >
          <header
            ref={headerRef}
            data-canvas-slot="header"
            style={{
              display: 'flex',
              justifyContent: headerAlignJustify,
              alignItems: 'center',
              gap: '3%',
              fontSize: '0.5em',
              fontWeight: 900,
              letterSpacing: '0.13em',
              color: els.header.color ?? theme.primaryColor,
              ...elementTransformStyle(els.header, width, height),
            }}
          >
            <span>{headerLabel}</span>
            {showCounter && (
              <span style={{ flexShrink: 0, background: `${els.header.color ?? theme.primaryColor}15`, padding: '0.7em 0.9em', borderRadius: '2em', letterSpacing: '0.05em' }}>
                {String(number).padStart(2, '0')}/{String(total).padStart(2, '0')}
              </span>
            )}
          </header>

          <div
            ref={questionRef}
            data-canvas-slot="question"
            lang="ja"
            style={{
              textAlign: els.question.align ?? 'center',
              fontSize: `${Math.min(1.48, 29 / Math.max(1, Array.from(questionLabel).length))}em`,
              fontWeight: 800,
              lineHeight: 1.22,
              overflowWrap: 'anywhere',
              color: els.question.color ?? theme.textColor,
              ...elementTransformStyle(els.question, width, height),
            }}
          >
            {questionLabel}
          </div>

          <Countdown
            progress={countdownProgress}
            seconds={Math.ceil(countdownRemaining / fps)}
            accent={countdownAccent}
            style={theme.countdownStyle}
            boxStyle={{
              ...elementTransformStyle(els.countdown, width, height, false),
              fontSize: `${els.countdown.scale / 100}em`,
            }}
            refs={{ box: boxRef, bar: barRef, ring: ringRef }}
          />

          <div
            ref={kanjiRef}
            data-canvas-slot="kanji"
            style={{
              display: 'grid',
              placeItems: 'center',
              minHeight: 0,
              height: '100%',
              containerType: 'size',
              ...elementTransformStyle(els.kanji, width, height),
            }}
          >
            {config.strokeAnimation ? (
              <div style={{ width: `min(${animatedWidth}px, ${Math.max(1, characters.length) * 96}cqh, 100%)`, transform: 'translateY(-2%)' }}>
                <StrokeAnimation
                  characters={characters}
                  animate={config.strokeAnimation}
                  endFrame={Math.max(1, scene.revealFrame - 1)}
                  strokeWidth={theme.strokeWidth}
                  color={els.kanji.color ?? theme.strokeColor}
                />
              </div>
            ) : (
              <div
                lang="ja"
                style={{
                  color: els.kanji.color ?? theme.strokeColor,
                  fontWeight: 700,
                  lineHeight: 1.08,
                  letterSpacing: '-0.02em',
                  whiteSpace: 'nowrap',
                  textAlign: els.kanji.align ?? 'center',
                  fontSize: `min(82cqh, ${90 / Math.max(1, Array.from(scene.question.word.kanji).length * 1.02)}cqw, ${Math.round(height * 0.15)}px)`,
                  transform: 'translateY(-2%)',
                }}
              >
                {scene.question.word.kanji}
              </div>
            )}
          </div>

          <div
            ref={optionsRef}
            data-canvas-slot="options"
            lang="ja"
            style={{
              display: 'grid',
              gridTemplateColumns: compact ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)',
              gap: height * 0.011,
              fontWeight: 750,
              ...elementTransformStyle(els.options, width, height),
            }}
          >
            {scene.question.options.map((option, index) => {
              const correct = isRevealed && index === scene.question.correctIndex
              const baseAccent = els.options.color ?? theme.primaryColor
              const accent = correct ? theme.correctColor : baseAccent
              const fullWidth = compact && scene.question.options.length % 2 === 1 && index === scene.question.options.length - 1
              return (
                <div
                  key={index}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.7em minmax(0, 1fr) 1.7em',
                    alignItems: 'center',
                    gridColumn: fullWidth ? '1 / -1' : undefined,
                    gap: '0.46em',
                    background: correct ? `${theme.correctColor}22` : `color-mix(in srgb, ${theme.backgroundColor} 66%, white)`,
                    border: `${Math.max(1, size * 3)}px solid ${accent}${correct ? '' : '2C'}`,
                    padding: '0.30em 0.52em',
                    borderRadius: '0.6em',
                    opacity: isRevealed && !correct ? 0.52 : 1,
                    boxShadow: `0 0.14em 0.36em ${accent}1F`,
                    minHeight: height * 0.049,
                    boxSizing: 'border-box',
                  }}
                >
                  <span style={{ display: 'grid', placeItems: 'center', color: accent, background: `${accent}1A`, height: '1.7em', borderRadius: '0.39em', fontSize: '0.82em' }}>
                    {String.fromCharCode(65 + index)}
                  </span>
                  <span style={{ textAlign: els.options.align ?? 'center', fontSize: `${Math.min(1, (compact && !fullWidth ? 9 : 17) / Array.from(option).length)}em`, overflowWrap: 'anywhere' }}>
                    {option}
                  </span>
                  <span aria-hidden="true" style={{ textAlign: 'center', color: theme.correctColor }}>{correct ? '✓' : ''}</span>
                </div>
              )
            })}
          </div>

          <footer
            ref={footerRef}
            data-canvas-slot="footer"
            style={{
              display: 'grid',
              gap: '0.3em',
              textAlign: els.footer.align ?? 'center',
              fontSize: '0.55em',
              fontWeight: 725,
              overflowWrap: 'anywhere',
              ...elementTransformStyle(els.footer, width, height),
              ...(els.footer.color ? { color: els.footer.color } : {}),
            }}
          >
            {theme.showMeaning && (
              <span style={{ visibility: isRevealed ? 'visible' : 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {scene.question.word.meaning}
              </span>
            )}
            {theme.watermark && <span style={{ color: els.footer.color ?? theme.primaryColor }}>{theme.watermark}</span>}
          </footer>
        </div>
      </AbsoluteFill>
      {sceneAudioCues(scene, config).map(cue => (
        <Sequence key={`${cue.kind}-${cue.startFrame}`} from={cue.startFrame} durationInFrames={cue.endFrame - cue.startFrame} layout="none">
          <Html5Audio src={mediaSource(cue.source)} volume={cue.volume} />
        </Sequence>
      ))}
    </AbsoluteFill>
  )
}
