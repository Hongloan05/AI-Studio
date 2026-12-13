import { useCallback, useRef, useState } from 'react'
import { Move } from 'lucide-react'
import type { LogoPosition, Theme } from '../../shared/contracts'
import { logoCoordsFromDrag, logoSizeFromCornerDrag } from '../../shared/logo-bg'

export interface LogoPlacementChange {
  logoPosition?: LogoPosition
  logoX?: number
  logoY?: number
  logoSize?: number
}

interface DragState {
  mode: 'move' | 'resize'
  pointerId: number
  grabOffsetX: number
  grabOffsetY: number
  logoWidth: number
  logoHeight: number
  startX: number
  startY: number
  startSize: number
  anchorX: number
  anchorY: number
}

interface UseLogoStageDragArgs {
  theme: Pick<Theme, 'logoX' | 'logoY' | 'logoSize' | 'logoImage'>
  onChange: (patch: LogoPlacementChange) => void
}

function useLogoStageDrag({ theme, onChange }: UseLogoStageDragArgs) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const logoBoxRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [draggingMode, setDraggingMode] = useState<'move' | 'resize' | null>(null)

  const measureLogoBox = useCallback((stageWidth: number) => {
    const measured = logoBoxRef.current?.getBoundingClientRect()
    if (measured && measured.width > 0 && measured.height > 0) {
      return { width: measured.width, height: measured.height, rect: measured }
    }
    const approxWidth = Math.max(24, stageWidth * 0.93 * (theme.logoSize / 100))
    return { width: approxWidth, height: approxWidth, rect: null }
  }, [theme.logoSize])

  const onStagePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>, allowEmptyJump: boolean) => {
    if (!theme.logoImage || event.button !== 0) return
    const stage = stageRef.current
    if (!stage) return
    const stageRect = stage.getBoundingClientRect()
    if (stageRect.width <= 0 || stageRect.height <= 0) return

    const { width: logoWidth, height: logoHeight, rect: logoRect } = measureLogoBox(stageRect.width)
    const clickedInsideLogo = !!logoRect
      && event.clientX >= logoRect.left
      && event.clientX <= logoRect.right
      && event.clientY >= logoRect.top
      && event.clientY <= logoRect.bottom

    if (!clickedInsideLogo && !allowEmptyJump) return

    event.preventDefault()
    event.stopPropagation()

    const grabOffsetX = clickedInsideLogo && logoRect ? event.clientX - logoRect.left : logoWidth / 2
    const grabOffsetY = clickedInsideLogo && logoRect ? event.clientY - logoRect.top : logoHeight / 2

    dragRef.current = {
      mode: 'move',
      pointerId: event.pointerId,
      grabOffsetX,
      grabOffsetY,
      logoWidth,
      logoHeight,
      startX: event.clientX,
      startY: event.clientY,
      startSize: theme.logoSize,
      anchorX: theme.logoX,
      anchorY: theme.logoY,
    }
    setDraggingMode('move')
    event.currentTarget.setPointerCapture(event.pointerId)

    if (!clickedInsideLogo) {
      const next = logoCoordsFromDrag({
        stage: stageRect,
        logoWidth,
        logoHeight,
        clientX: event.clientX,
        clientY: event.clientY,
        grabOffsetX,
        grabOffsetY,
      })
      onChange({ logoPosition: 'custom', ...next })
    }
  }, [measureLogoBox, onChange, theme.logoImage, theme.logoSize, theme.logoX, theme.logoY])

  const onResizePointerDown = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    if (!theme.logoImage || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const stage = stageRef.current
    if (!stage) return
    const stageRect = stage.getBoundingClientRect()
    const { width: logoWidth, height: logoHeight } = measureLogoBox(stageRect.width)

    dragRef.current = {
      mode: 'resize',
      pointerId: event.pointerId,
      grabOffsetX: 0,
      grabOffsetY: 0,
      logoWidth,
      logoHeight,
      startX: event.clientX,
      startY: event.clientY,
      startSize: theme.logoSize,
      anchorX: theme.logoX,
      anchorY: theme.logoY,
    }
    setDraggingMode('resize')
    stage.setPointerCapture(event.pointerId)
  }, [measureLogoBox, theme.logoImage, theme.logoSize, theme.logoX, theme.logoY])

  const onStagePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    const stage = stageRef.current
    if (!stage) return
    const stageRect = stage.getBoundingClientRect()

    if (active.mode === 'move') {
      const next = logoCoordsFromDrag({
        stage: stageRect,
        logoWidth: active.logoWidth,
        logoHeight: active.logoHeight,
        clientX: event.clientX,
        clientY: event.clientY,
        grabOffsetX: active.grabOffsetX,
        grabOffsetY: active.grabOffsetY,
      })
      onChange({ logoPosition: 'custom', ...next })
      return
    }

    const nextSize = logoSizeFromCornerDrag({
      startSize: active.startSize,
      stageWidth: stageRect.width,
      dx: event.clientX - active.startX,
      dy: event.clientY - active.startY,
      logoX: active.anchorX,
      logoY: active.anchorY,
    })
    onChange({ logoSize: nextSize })
  }, [onChange])

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    dragRef.current = null
    setDraggingMode(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  return {
    stageRef,
    logoBoxRef,
    draggingMode,
    onStagePointerDown,
    onResizePointerDown,
    onStagePointerMove,
    endDrag,
  }
}

interface LogoHandleBoxProps {
  theme: Theme
  logoBoxRef: React.RefObject<HTMLDivElement | null>
  draggingMode: 'move' | 'resize' | null
  visibleImage: boolean
  interactiveBox: boolean
  onResizePointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void
}

function LogoHandleBox({
  theme,
  logoBoxRef,
  draggingMode,
  visibleImage,
  interactiveBox,
  onResizePointerDown,
}: LogoHandleBoxProps) {
  const handleVertical = theme.logoY > 50 ? 'top' : 'bottom'
  const handleHorizontal = theme.logoX > 50 ? 'left' : 'right'

  return (
    <div
      ref={logoBoxRef}
      className={draggingMode ? 'logo-drag-handle is-dragging' : 'logo-drag-handle'}
      aria-label="Kéo để đổi vị trí logo"
      style={{
        left: `${theme.logoX}%`,
        top: `${theme.logoY}%`,
        transform: `translate(-${theme.logoX}%, -${theme.logoY}%)`,
        width: `${theme.logoSize}%`,
        pointerEvents: interactiveBox ? 'auto' : 'none',
      }}
    >
      <img
        src={theme.logoImage}
        alt=""
        draggable={false}
        style={{
          width: '100%',
          height: 'auto',
          maxHeight: '100%',
          objectFit: 'contain',
          display: 'block',
          opacity: visibleImage ? theme.logoOpacity : 0,
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      />
      <button
        type="button"
        className={`logo-resize-dot is-${handleVertical}-${handleHorizontal}`}
        title="Kéo góc này để chỉnh cỡ logo"
        aria-label="Kéo để chỉnh cỡ logo"
        onPointerDown={onResizePointerDown}
      />
    </div>
  )
}

export function LogoPositionPad({
  theme,
  questionText,
  onChange,
}: {
  theme: Theme
  questionText: string
  onChange: (patch: LogoPlacementChange) => void
}) {
  const {
    stageRef,
    logoBoxRef,
    draggingMode,
    onStagePointerDown,
    onResizePointerDown,
    onStagePointerMove,
    endDrag,
  } = useLogoStageDrag({ theme, onChange })

  if (!theme.logoImage) return null

  return (
    <div className="logo-pad-wrap">
      <div
        ref={stageRef}
        className={draggingMode ? 'logo-drag-pad is-dragging' : 'logo-drag-pad'}
        style={{ background: theme.backgroundColor, color: theme.textColor }}
        role="application"
        aria-label="Khu vực kéo thả chỉnh vị trí và kích thước logo"
        onPointerDown={(event) => onStagePointerDown(event, true)}
        onPointerMove={onStagePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="logo-pad-wireframe" aria-hidden="true">
          <div className="wire-top">
            <span className="wire-tag" style={{ color: theme.primaryColor }}>JAPANESE KANJI QUIZ</span>
            <span className="wire-pill">01/01</span>
          </div>
          <div className="wire-question">{questionText}</div>
          <div className="wire-bar" style={{ background: theme.primaryColor }} />
          <div className="wire-kanji" style={{ color: theme.strokeColor }}>漢</div>
          <div className="wire-options">
            <span />
            <span />
            <span />
          </div>
          <span className="wire-watermark">{theme.watermark}</span>
        </div>
        <div className="logo-safe-guide">
          <LogoHandleBox
            theme={theme}
            logoBoxRef={logoBoxRef}
            draggingMode={draggingMode}
            visibleImage
            interactiveBox
            onResizePointerDown={onResizePointerDown}
          />
        </div>
      </div>
      <div className="logo-pad-meta">
        <strong className="icon-heading"><Move size={14} /> Kéo bằng chuột</strong>
        <small className="muted">Giữ chuột lên logo để kéo tự do, click điểm bất kỳ để đặt nhanh, hoặc kéo chấm góc để đổi kích thước.</small>
        <div className="logo-coord-badges">
          <span>X: {theme.logoX}%</span>
          <span>Y: {theme.logoY}%</span>
          <span>Cỡ: {theme.logoSize}%</span>
        </div>
      </div>
    </div>
  )
}

export function LogoPreviewOverlay({
  theme,
  fullSurface,
  onChange,
}: {
  theme: Theme
  fullSurface: boolean
  onChange: (patch: LogoPlacementChange) => void
}) {
  const {
    stageRef,
    logoBoxRef,
    draggingMode,
    onStagePointerDown,
    onResizePointerDown,
    onStagePointerMove,
    endDrag,
  } = useLogoStageDrag({ theme, onChange })

  if (!theme.logoImage) return null

  return (
    <div
      ref={stageRef}
      className={[
        'logo-preview-overlay',
        fullSurface ? 'is-active' : '',
        draggingMode ? 'is-dragging' : '',
      ].filter(Boolean).join(' ')}
      onPointerDown={(event) => onStagePointerDown(event, fullSurface)}
      onPointerMove={onStagePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={(event) => {
        if (draggingMode || fullSurface || (event.target as HTMLElement).closest('.logo-drag-handle')) {
          event.stopPropagation()
        }
      }}
    >
      <div className="logo-safe-guide">
        <LogoHandleBox
          theme={theme}
          logoBoxRef={logoBoxRef}
          draggingMode={draggingMode}
          visibleImage={false}
          interactiveBox
          onResizePointerDown={onResizePointerDown}
        />
      </div>
      {draggingMode && (
        <span className="logo-drag-hud">
          X {theme.logoX}% · Y {theme.logoY}% · Cỡ {theme.logoSize}%
        </span>
      )}
    </div>
  )
}
