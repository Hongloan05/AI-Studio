import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { CanvasElementKey, ElementLayout, TemplateElementKey, Theme } from '../../shared/contracts'
import { templateElementKeys } from '../../shared/contracts'
import { logoCoordsFromDrag, logoSizeFromCornerDrag } from '../../shared/logo-bg'
import {
  elementOffsetFromDrag,
  elementScaleFromCornerDrag,
  getElementMeta,
  resolveElements,
} from '../../shared/template-layout'
import type { LogoPlacementChange } from './LogoDragEditor'

interface MeasuredBox {
  left: number
  top: number
  width: number
  height: number
}

type DragSession =
  | {
      kind: 'element'
      key: TemplateElementKey
      mode: 'move' | 'resize'
      pointerId: number
      clientStartX: number
      clientStartY: number
      startX: number
      startY: number
      startScale: number
      stageWidth: number
      stageHeight: number
      boxWidth: number
      boxHeight: number
    }
  | {
      kind: 'logo'
      mode: 'move' | 'resize'
      pointerId: number
      clientStartX: number
      clientStartY: number
      grabOffsetX: number
      grabOffsetY: number
      logoWidth: number
      logoHeight: number
      startSize: number
      anchorX: number
      anchorY: number
      stageRect: { left: number; top: number; width: number; height: number }
    }

function measureSlotRect(stage: HTMLElement, key: TemplateElementKey): MeasuredBox | null {
  const host = stage.querySelector<HTMLElement>(`[data-canvas-slot="${key}"]`)
  if (!host) return null
  // For Kanji grid track, measure inner content wrapper if available so outline hugs characters tightly.
  const target = key === 'kanji' && host.firstElementChild instanceof HTMLElement
    ? host.firstElementChild
    : host
  const stageRect = stage.getBoundingClientRect()
  if (stageRect.width <= 0 || stageRect.height <= 0) return null
  const r = target.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return null
  const minW = 28
  const minH = 18
  const width = Math.max(minW, r.width)
  const height = Math.max(minH, r.height)
  const left = r.left - stageRect.left - (width - r.width) / 2
  const top = r.top - stageRect.top - (height - r.height) / 2
  return { left, top, width, height }
}

export function TemplateCanvasOverlay({
  frameRef,
  theme,
  selected,
  editEnabled,
  onSelect,
  onChangeElement,
  onChangeLogo,
}: {
  frameRef: React.RefObject<HTMLDivElement | null>
  theme: Theme
  selected: CanvasElementKey | null
  editEnabled: boolean
  onSelect: (key: CanvasElementKey) => void
  onChangeElement: (key: TemplateElementKey, patch: Partial<ElementLayout>) => void
  onChangeLogo: (patch: LogoPlacementChange) => void
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const logoBoxRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragSession | null>(null)
  const [rects, setRects] = useState<Partial<Record<TemplateElementKey, MeasuredBox>>>({})
  const [dragHud, setDragHud] = useState<{ label: string; snappedX?: boolean; snappedY?: boolean } | null>(null)

  const elements = useMemo(() => resolveElements(theme), [theme])

  const refreshRects = useCallback(() => {
    const frame = frameRef.current
    if (!frame) return
    const next: Partial<Record<TemplateElementKey, MeasuredBox>> = {}
    for (const key of templateElementKeys) {
      if (!elements[key].visible) continue
      const measured = measureSlotRect(frame, key)
      if (measured) next[key] = measured
    }
    setRects((prev) => {
      for (const key of templateElementKeys) {
        const a = prev[key]
        const b = next[key]
        if (!a && !b) continue
        if (!a || !b) return next
        if (
          Math.abs(a.left - b.left) >= 0.5
          || Math.abs(a.top - b.top) >= 0.5
          || Math.abs(a.width - b.width) >= 0.5
          || Math.abs(a.height - b.height) >= 0.5
        ) {
          return next
        }
      }
      return prev
    })
  }, [elements, frameRef])

  useLayoutEffect(() => {
    if (!editEnabled) return
    refreshRects()
    const raf = requestAnimationFrame(refreshRects)
    const frame = frameRef.current
    if (!frame) return () => cancelAnimationFrame(raf)

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => refreshRects())
      : null
    resizeObserver?.observe(frame)

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => requestAnimationFrame(refreshRects))
      : null
    mutationObserver?.observe(frame, { childList: true, subtree: true })

    return () => {
      cancelAnimationFrame(raf)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
    }
  }, [editEnabled, frameRef, refreshRects, theme])

  const startElementDrag = useCallback((
    event: React.PointerEvent<HTMLElement>,
    key: TemplateElementKey,
    mode: 'move' | 'resize',
    box: MeasuredBox,
  ) => {
    if (event.button !== 0 || !overlayRef.current || !frameRef.current) return
    event.preventDefault()
    event.stopPropagation()
    onSelect(key)
    const stageRect = frameRef.current.getBoundingClientRect()
    const current = elements[key]
    dragRef.current = {
      kind: 'element',
      key,
      mode,
      pointerId: event.pointerId,
      clientStartX: event.clientX,
      clientStartY: event.clientY,
      startX: current.x,
      startY: current.y,
      startScale: current.scale,
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      boxWidth: box.width,
      boxHeight: box.height,
    }
    setDragHud({
      label: `${getElementMeta(key).label} · X ${current.x}% · Y ${current.y}% · Cỡ ${current.scale}%`,
      snappedX: current.x === 0,
      snappedY: current.y === 0,
    })
    overlayRef.current.setPointerCapture(event.pointerId)
  }, [elements, frameRef, onSelect])

  const startLogoDrag = useCallback((
    event: React.PointerEvent<HTMLElement>,
    mode: 'move' | 'resize',
  ) => {
    if (event.button !== 0 || !theme.logoImage || !overlayRef.current || !frameRef.current) return
    event.preventDefault()
    event.stopPropagation()
    onSelect('logo')
    const stageRect = frameRef.current.getBoundingClientRect()
    const measured = logoBoxRef.current?.getBoundingClientRect()
    const logoWidth = measured && measured.width > 0 ? measured.width : Math.max(24, stageRect.width * 0.93 * (theme.logoSize / 100))
    const logoHeight = measured && measured.height > 0 ? measured.height : logoWidth
    dragRef.current = {
      kind: 'logo',
      mode,
      pointerId: event.pointerId,
      clientStartX: event.clientX,
      clientStartY: event.clientY,
      grabOffsetX: measured ? event.clientX - measured.left : logoWidth / 2,
      grabOffsetY: measured ? event.clientY - measured.top : logoHeight / 2,
      logoWidth,
      logoHeight,
      startSize: theme.logoSize,
      anchorX: theme.logoX,
      anchorY: theme.logoY,
      stageRect: { left: stageRect.left, top: stageRect.top, width: stageRect.width, height: stageRect.height },
    }
    setDragHud({ label: `Logo · X ${theme.logoX}% · Y ${theme.logoY}% · Cỡ ${theme.logoSize}%` })
    overlayRef.current.setPointerCapture(event.pointerId)
  }, [frameRef, onSelect, theme.logoImage, theme.logoSize, theme.logoX, theme.logoY])

  const onOverlayPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    const dxPx = event.clientX - active.clientStartX
    const dyPx = event.clientY - active.clientStartY

    if (active.kind === 'logo') {
      if (active.mode === 'move') {
        const next = logoCoordsFromDrag({
          stage: active.stageRect,
          logoWidth: active.logoWidth,
          logoHeight: active.logoHeight,
          clientX: event.clientX,
          clientY: event.clientY,
          grabOffsetX: active.grabOffsetX,
          grabOffsetY: active.grabOffsetY,
        })
        onChangeLogo({ logoPosition: 'custom', ...next })
        setDragHud({ label: `Logo · X ${next.logoX}% · Y ${next.logoY}% · Cỡ ${active.startSize}%` })
      } else {
        const nextSize = logoSizeFromCornerDrag({
          startSize: active.startSize,
          stageWidth: active.stageRect.width,
          dx: dxPx,
          dy: dyPx,
          logoX: active.anchorX,
          logoY: active.anchorY,
        })
        onChangeLogo({ logoSize: nextSize })
        setDragHud({ label: `Logo · X ${active.anchorX}% · Y ${active.anchorY}% · Cỡ ${nextSize}%` })
      }
      return
    }

    if (active.mode === 'move') {
      const next = elementOffsetFromDrag({
        startX: active.startX,
        startY: active.startY,
        dxPx,
        dyPx,
        stageWidth: active.stageWidth,
        stageHeight: active.stageHeight,
      })
      onChangeElement(active.key, { x: next.x, y: next.y })
      setDragHud({
        label: `${getElementMeta(active.key).label} · X ${next.x}% · Y ${next.y}%`,
        snappedX: next.snappedX,
        snappedY: next.snappedY,
      })
    } else {
      const nextScale = elementScaleFromCornerDrag({
        startScale: active.startScale,
        dxPx,
        dyPx,
        boxWidth: active.boxWidth,
        boxHeight: active.boxHeight,
      })
      onChangeElement(active.key, { scale: nextScale })
      setDragHud({ label: `${getElementMeta(active.key).label} · Tỉ lệ ${nextScale}%` })
    }
  }, [onChangeElement, onChangeLogo])

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    dragRef.current = null
    setDragHud(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    requestAnimationFrame(refreshRects)
  }, [refreshRects])

  if (!editEnabled) return null

  const logoVert = theme.logoY > 50 ? 'top' : 'bottom'
  const logoHoriz = theme.logoX > 50 ? 'left' : 'right'

  return (
    <div
      ref={overlayRef}
      className={dragHud ? 'canvas-editor-overlay is-dragging' : 'canvas-editor-overlay'}
      onPointerMove={onOverlayPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {dragHud?.snappedX && <div className="canvas-snap-line is-vertical" aria-hidden="true" />}
      {dragHud?.snappedY && <div className="canvas-snap-line is-horizontal" aria-hidden="true" />}

      {templateElementKeys.map((key) => {
        const box = rects[key]
        const cfg = elements[key]
        if (!box || !cfg.visible) return null
        const isSelected = selected === key
        const boxStyle: CSSProperties = {
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
        }
        return (
          <div
            key={key}
            role="button"
            tabIndex={0}
            aria-label={`Di chuyển hoặc chỉnh ${getElementMeta(key).label}`}
            className={isSelected ? 'canvas-slot-box is-selected' : 'canvas-slot-box'}
            style={boxStyle}
            onPointerDown={(event) => startElementDrag(event, key, 'move', box)}
            onClick={(event) => {
              event.stopPropagation()
              onSelect(key)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelect(key)
              }
            }}
          >
            {isSelected && <span className="canvas-slot-tag">{getElementMeta(key).label}</span>}
            {isSelected && (
              <button
                type="button"
                className="logo-resize-dot is-bottom-right"
                title="Kéo góc này để phóng to / thu nhỏ"
                aria-label={`Chỉnh kích thước ${getElementMeta(key).label}`}
                onPointerDown={(event) => startElementDrag(event, key, 'resize', box)}
              />
            )}
          </div>
        )
      })}

      {theme.logoImage && (
        <div className="logo-safe-guide">
          <div
            ref={logoBoxRef}
            role="button"
            tabIndex={0}
            className={selected === 'logo' ? 'canvas-slot-box is-selected is-logo' : 'canvas-slot-box is-logo'}
            aria-label="Kéo để đổi vị trí hoặc kích thước logo"
            style={{
              left: `${theme.logoX}%`,
              top: `${theme.logoY}%`,
              transform: `translate(-${theme.logoX}%, -${theme.logoY}%)`,
              width: `${theme.logoSize}%`,
            }}
            onPointerDown={(event) => startLogoDrag(event, 'move')}
            onClick={(event) => {
              event.stopPropagation()
              onSelect('logo')
            }}
          >
            <img
              src={theme.logoImage}
              alt=""
              draggable={false}
              style={{ width: '100%', height: 'auto', opacity: 0, display: 'block', pointerEvents: 'none' }}
            />
            {selected === 'logo' && <span className="canvas-slot-tag">Logo</span>}
            <button
              type="button"
              className={`logo-resize-dot is-${logoVert}-${logoHoriz}`}
              title="Kéo góc này để chỉnh cỡ logo"
              aria-label="Kéo để chỉnh cỡ logo"
              onPointerDown={(event) => startLogoDrag(event, 'resize')}
            />
          </div>
        </div>
      )}

      {dragHud && <span className="logo-drag-hud">{dragHud.label}</span>}
    </div>
  )
}
