import type { CSSProperties } from 'react'
import type { Theme } from '../../shared/contracts'

export function PreviewPoster({ theme, questionText = 'これはなんですか？' }: { theme?: Theme; questionText?: string }) {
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

  return <div className="poster" style={style} aria-label="Mẫu bố cục video tĩnh">
    {theme?.logoImage && <div aria-hidden="true" style={{ position: 'absolute', inset: '3.5%', pointerEvents: 'none', zIndex: 2 }}>
      <img src={theme.logoImage} alt="" style={{
        position: 'absolute',
        left: `${theme.logoX}%`,
        top: `${theme.logoY}%`,
        transform: `translate(-${theme.logoX}%, -${theme.logoY}%)`,
        width: `${theme.logoSize}%`,
        maxHeight: `${Math.min(45, theme.logoSize * 1.5)}%`,
        objectFit: 'contain',
        opacity: theme.logoOpacity,
      }} />
    </div>}
    <div className="poster-title">JAPANESE KANJI QUIZ</div>
    <div className="poster-count">01 / 05</div>
    <p className="poster-question" lang="ja" style={theme ? { fontSize: Math.min(24, Math.max(12, theme.fontSize / 6)) } : undefined}>{questionText}</p>
    {theme?.countdownStyle !== 'ring' && <div className="poster-progress" aria-hidden><span /></div>}
    <div className={'poster-timer ' + (theme?.countdownStyle && theme.countdownStyle !== 'bar' ? 'poster-timer-ring' : '')}>3</div>
    <div className="poster-kanji-wrap" lang="ja"><span className="poster-kanji">自</span><span className="poster-kanji">然</span></div>
    {theme?.showMeaning && <small>Thiên nhiên</small>}
    <div className="poster-options" lang="ja">{['しぜん', 'しま', 'あつい', 'もり'].map((option, index) => <div className="poster-option" key={option}><b>{'ABCD'[index]}</b>{option}</div>)}</div>
    <div className="poster-foot">{theme?.watermark ?? 'KANJI AI STUDIO'}</div>
  </div>
}

