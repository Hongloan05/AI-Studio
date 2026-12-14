import type { CSSProperties } from 'react'
import type { ElementLayout, Theme } from '../../shared/contracts'
import { resolveElements } from '../../shared/template-layout'

function posterSlotStyle(el: ElementLayout): CSSProperties {
  return {
    visibility: el.visible ? 'visible' : 'hidden',
    width: el.width ? `${el.width}%` : undefined,
    transform: `translate(${(el.x / 100) * 250}px, ${(el.y / 100) * 444}px) scale(${el.scale / 100})`,
    transformOrigin: 'center center',
    ...(el.color ? { color: el.color } : {}),
    ...(el.align ? { textAlign: el.align } : {}),
  }
}

export function PreviewPoster({ theme, questionText = 'これはなんですか？' }: { theme?: Theme; questionText?: string }) {
  const els = resolveElements(theme)
  const effectiveQuestion = theme?.questionTextOverride?.trim() || questionText
  const headerLabel = theme?.headerText ?? 'JAPANESE KANJI QUIZ'
  const showCounter = theme?.showQuestionCounter !== false

  const style = theme ? {
    '--poster-bg': theme.backgroundColor,
    '--poster-accent': theme.primaryColor,
    '--poster-text': theme.textColor,
    '--poster-stroke': theme.strokeColor,
    fontFamily: theme.fontFamily,
    backgroundImage: theme.backgroundImage ? 'url("' + theme.backgroundImage + '")' : undefined,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  } as CSSProperties : undefined

  return (
    <div className="poster" style={style} aria-label="Mẫu bố cục video tĩnh">
      {theme?.logoImage && (
        <div aria-hidden="true" style={{ position: 'absolute', inset: '3.5%', pointerEvents: 'none', zIndex: 2 }}>
          <img
            data-canvas-slot="logo"
            src={theme.logoImage}
            alt=""
            style={{
              position: 'absolute',
              left: `${theme.logoX}%`,
              top: `${theme.logoY}%`,
              transform: `translate(-${theme.logoX}%, -${theme.logoY}%)`,
              width: `${theme.logoSize}%`,
              maxHeight: `${Math.min(45, theme.logoSize * 1.5)}%`,
              objectFit: 'contain',
              opacity: theme.logoOpacity,
            }}
          />
        </div>
      )}
      <div data-canvas-slot="header" style={posterSlotStyle(els.header)}>
        <div className="poster-title" style={els.header.color ? { color: els.header.color } : undefined}>{headerLabel}</div>
        {showCounter && <div className="poster-count">01 / 05</div>}
      </div>
      <p
        data-canvas-slot="question"
        className="poster-question"
        lang="ja"
        style={{
          ...(theme ? { fontSize: Math.min(24, Math.max(12, theme.fontSize / 6)) } : {}),
          ...posterSlotStyle(els.question),
        }}
      >
        {effectiveQuestion}
      </p>
      <div data-canvas-slot="countdown" style={{ width: '100%', ...posterSlotStyle(els.countdown) }}>
        {theme?.countdownStyle !== 'ring' && (
          <div className="poster-progress" aria-hidden>
            <span style={els.countdown.color ? { background: els.countdown.color } : undefined} />
          </div>
        )}
        <div
          className={'poster-timer ' + (theme?.countdownStyle && theme.countdownStyle !== 'bar' ? 'poster-timer-ring' : '')}
          style={els.countdown.color ? { color: els.countdown.color, borderTopColor: els.countdown.color } : undefined}
        >
          3
        </div>
      </div>
      <div data-canvas-slot="kanji" className="poster-kanji-wrap" lang="ja" style={posterSlotStyle(els.kanji)}>
        <span className="poster-kanji" style={els.kanji.color ? { color: els.kanji.color } : undefined}>自</span>
        <span className="poster-kanji" style={els.kanji.color ? { color: els.kanji.color } : undefined}>然</span>
      </div>
      <div data-canvas-slot="options" className="poster-options" lang="ja" style={posterSlotStyle(els.options)}>
        {['しぜん', 'しま', 'あつい', 'もり'].map((option, index) => (
          <div className="poster-option" key={option} style={els.options.color ? { borderColor: `${els.options.color}44` } : undefined}>
            <b style={els.options.color ? { color: els.options.color, background: `${els.options.color}22` } : undefined}>{'ABCD'[index]}</b>
            {option}
          </div>
        ))}
      </div>
      <div data-canvas-slot="footer" style={{ width: '100%', ...posterSlotStyle(els.footer) }}>
        {theme?.showMeaning && <small style={{ display: 'block', marginTop: 4 }}>Thiên nhiên</small>}
        <div className="poster-foot" style={els.footer.color ? { color: els.footer.color } : undefined}>
          {theme?.watermark ?? 'KANJI AI STUDIO'}
        </div>
      </div>
    </div>
  )
}
