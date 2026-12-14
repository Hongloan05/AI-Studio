import { Eye, EyeOff, RotateCcw, SlidersHorizontal } from 'lucide-react'
import type { CanvasElementKey, ElementAlign, ElementLayout, LogoPosition, TemplateElementKey, Theme } from '../../shared/contracts'
import { defaultElementLayout, templateElementKeys } from '../../shared/contracts'
import { getElementMeta, isElementCustomized, resolveElements } from '../../shared/template-layout'
import { Button, Field, NumberField, Toggle } from './Controls'
import type { LogoPlacementChange } from './LogoDragEditor'

const alignOptions: Array<{ id: ElementAlign; label: string }> = [
  { id: 'left', label: 'Trái' },
  { id: 'center', label: 'Giữa' },
  { id: 'right', label: 'Phải' },
]

const logoPresets: Array<{ id: LogoPosition; label: string; x: number; y: number }> = [
  { id: 'top-left', label: 'Trên trái', x: 0, y: 0 },
  { id: 'top-center', label: 'Trên giữa', x: 50, y: 0 },
  { id: 'top-right', label: 'Trên phải', x: 100, y: 0 },
  { id: 'bottom-left', label: 'Dưới trái', x: 0, y: 100 },
  { id: 'bottom-right', label: 'Dưới phải', x: 100, y: 100 },
]

const chipLabels: Record<CanvasElementKey, string> = {
  header: 'Tiêu đề',
  question: 'Câu hỏi',
  countdown: 'Đếm ngược',
  kanji: 'Chữ Kanji',
  options: 'Đáp án',
  footer: 'Watermark',
  logo: 'Logo',
}

export function TemplateElementInspector({
  theme,
  questionText,
  strokeAnimation,
  selected,
  onSelect,
  onUpdateTheme,
  onUpdateElement,
  onUpdateLogo,
  onResetElement,
  onResetAllElements,
  onToggleStrokeAnimation,
}: {
  theme: Theme
  questionText: string
  strokeAnimation: boolean
  selected: CanvasElementKey
  onSelect: (key: CanvasElementKey) => void
  onUpdateTheme: <K extends keyof Theme>(key: K, value: Theme[K]) => void
  onUpdateElement: (key: TemplateElementKey, patch: Partial<ElementLayout>) => void
  onUpdateLogo: (patch: LogoPlacementChange) => void
  onResetElement: (key: TemplateElementKey) => void
  onResetAllElements: () => void
  onToggleStrokeAnimation: (checked: boolean) => void
}) {
  const elements = resolveElements(theme)
  const anyCustomized = templateElementKeys.some((k) => isElementCustomized(elements[k]))
    || theme.headerText !== 'JAPANESE KANJI QUIZ'
    || !theme.showQuestionCounter
    || Boolean(theme.questionTextOverride)

  const keysOrder: CanvasElementKey[] = ['header', 'question', 'countdown', 'kanji', 'options', 'footer', 'logo']

  const currentEl = selected !== 'logo' ? elements[selected] : null
  const defaultColorForSelected = (() => {
    switch (selected) {
      case 'header': return theme.primaryColor
      case 'question': return theme.textColor
      case 'countdown': return theme.primaryColor
      case 'kanji': return theme.strokeColor
      case 'options': return theme.primaryColor
      case 'footer': return theme.primaryColor
      default: return theme.primaryColor
    }
  })()

  return (
    <div className="canvas-inspector">
      <div className="canvas-inspector-head">
        <strong className="icon-heading" style={{ fontSize: 13 }}>
          <SlidersHorizontal size={14} /> Thành phần trên khung hình
        </strong>
        {anyCustomized && (
          <Button variant="quiet" className="batch-card-toggle" onClick={onResetAllElements} title="Đưa toàn bộ thành phần về bố cục mặc định">
            <RotateCcw size={13} /> Đặt lại tất cả
          </Button>
        )}
      </div>

      <div className="canvas-element-chips" role="tablist" aria-label="Chọn thành phần để di chuyển hoặc chỉnh sửa">
        {keysOrder.map((key) => {
          const isActive = selected === key
          const hidden = key !== 'logo' && !elements[key].visible
          const modified = key !== 'logo' ? isElementCustomized(elements[key]) : Boolean(theme.logoImage)
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={[
                'canvas-chip',
                isActive ? 'is-active' : '',
                hidden ? 'is-hidden-slot' : '',
              ].filter(Boolean).join(' ')}
              onClick={() => onSelect(key)}
            >
              <span>{chipLabels[key]}</span>
              {hidden ? <EyeOff size={11} /> : modified ? <span className="canvas-chip-dot" aria-hidden="true" /> : null}
            </button>
          )
        })}
      </div>

      {selected === 'logo' ? (
        <div className="canvas-inspector-body">
          {!theme.logoImage ? (
            <p className="muted" style={{ margin: 0 }}>
              Chưa có ảnh logo. Hãy tải lên ở mục <strong>Logo thương hiệu &amp; Xóa nền tự động</strong> bên trái để kéo thả trực tiếp.
            </p>
          ) : (
            <>
              <div className="canvas-preset-row">
                {logoPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={theme.logoPosition === preset.id ? 'canvas-mini-btn is-active' : 'canvas-mini-btn'}
                    onClick={() => onUpdateLogo({ logoPosition: preset.id, logoX: preset.x, logoY: preset.y })}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="field-grid">
                <Field label={`Vị trí ngang (X) · ${theme.logoX}%`}>
                  <input type="range" min={0} max={100} step={1} value={theme.logoX} onChange={(e) => onUpdateLogo({ logoPosition: 'custom', logoX: +e.target.value })} />
                </Field>
                <Field label={`Vị trí dọc (Y) · ${theme.logoY}%`}>
                  <input type="range" min={0} max={100} step={1} value={theme.logoY} onChange={(e) => onUpdateLogo({ logoPosition: 'custom', logoY: +e.target.value })} />
                </Field>
                <Field label={`Kích thước logo · ${theme.logoSize}%`}>
                  <input type="range" min={4} max={40} step={1} value={theme.logoSize} onChange={(e) => onUpdateLogo({ logoSize: +e.target.value })} />
                </Field>
                <Field label={`Độ đậm · ${Math.round(theme.logoOpacity * 100)}%`}>
                  <input type="range" min={0.1} max={1} step={0.05} value={theme.logoOpacity} onChange={(e) => onUpdateTheme('logoOpacity', +e.target.value)} />
                </Field>
              </div>
            </>
          )}
        </div>
      ) : currentEl ? (
        <div className="canvas-inspector-body">
          <div className="canvas-inspector-subhead">
            <div>
              <strong>{getElementMeta(selected).label}</strong>
              <small className="muted" style={{ display: 'block' }}>{getElementMeta(selected).hint}</small>
            </div>
            <div className="button-row">
              <Button
                variant="quiet"
                className="batch-card-toggle"
                onClick={() => onUpdateElement(selected, { visible: !currentEl.visible })}
              >
                {currentEl.visible ? <><Eye size={13} /> Đang hiện</> : <><EyeOff size={13} /> Đang ẩn</>}
              </Button>
              {isElementCustomized(currentEl) && (
                <Button
                  variant="quiet"
                  className="batch-card-toggle"
                  onClick={() => onResetElement(selected)}
                  title="Đưa riêng thành phần này về vị trí mặc định"
                >
                  <RotateCcw size={13} /> Mặc định
                </Button>
              )}
            </div>
          </div>

          <div className="field-grid">
            <Field label={`Dịch ngang (X) · ${currentEl.x}%`}>
              <input
                type="range"
                min={-60}
                max={60}
                step={0.5}
                value={currentEl.x}
                onChange={(e) => onUpdateElement(selected, { x: +e.target.value })}
              />
            </Field>
            <Field label={`Dịch dọc (Y) · ${currentEl.y}%`}>
              <input
                type="range"
                min={-60}
                max={60}
                step={0.5}
                value={currentEl.y}
                onChange={(e) => onUpdateElement(selected, { y: +e.target.value })}
              />
            </Field>
            <Field label={`Tỉ lệ / Cỡ · ${currentEl.scale}%`}>
              <input
                type="range"
                min={40}
                max={220}
                step={5}
                value={currentEl.scale}
                onChange={(e) => onUpdateElement(selected, { scale: +e.target.value })}
              />
            </Field>
            {selected !== 'kanji' && (
              <Field label={`Độ rộng khối · ${currentEl.width ?? 100}%`}>
                <input
                  type="range"
                  min={40}
                  max={100}
                  step={2}
                  value={currentEl.width ?? 100}
                  onChange={(e) => {
                    const nextW = +e.target.value
                    onUpdateElement(selected, { width: nextW === 100 ? undefined : nextW })
                  }}
                />
              </Field>
            )}
          </div>

          <div className="field-grid">
            <Field label="Màu riêng thành phần">
              <div className="inline-input">
                <input
                  type="color"
                  aria-label={`Màu riêng cho ${getElementMeta(selected).label}`}
                  value={currentEl.color ?? defaultColorForSelected}
                  onChange={(e) => onUpdateElement(selected, { color: e.target.value })}
                />
                {currentEl.color && (
                  <Button variant="quiet" className="batch-card-toggle" onClick={() => onUpdateElement(selected, { color: undefined })}>
                    Theo mẫu
                  </Button>
                )}
              </div>
            </Field>

            {selected !== 'countdown' && (
              <Field label="Căn lề">
                <div className="canvas-preset-row">
                  {alignOptions.map((opt) => {
                    const active = (currentEl.align ?? 'center') === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={active ? 'canvas-mini-btn is-active' : 'canvas-mini-btn'}
                        onClick={() => onUpdateElement(selected, { align: opt.id === 'center' ? undefined : opt.id })}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </Field>
            )}
          </div>

          {selected === 'header' && (
            <div className="field-grid">
              <Field label="Chữ tiêu đề đầu video">
                <input
                  value={theme.headerText}
                  maxLength={80}
                  placeholder="JAPANESE KANJI QUIZ"
                  onChange={(e) => onUpdateTheme('headerText', e.target.value)}
                />
              </Field>
              <Toggle
                label="Hiện số câu (01/05)"
                checked={theme.showQuestionCounter}
                onChange={(checked) => onUpdateTheme('showQuestionCounter', checked)}
              />
            </div>
          )}

          {selected === 'question' && (
            <div className="field-grid">
              <div className="wide">
                <Field label="Nội dung câu hỏi riêng cho template">
                  <div className="inline-input">
                    <input
                      value={theme.questionTextOverride}
                      maxLength={200}
                      placeholder={`Mặc định theo Settings (${questionText})`}
                      onChange={(e) => onUpdateTheme('questionTextOverride', e.target.value)}
                    />
                    {theme.questionTextOverride && (
                      <Button variant="quiet" className="batch-card-toggle" onClick={() => onUpdateTheme('questionTextOverride', '')}>
                        Mặc định
                      </Button>
                    )}
                  </div>
                </Field>
              </div>
            </div>
          )}

          {selected === 'countdown' && (
            <div className="field-grid">
              <Field label="Kiểu đồng hồ đếm ngược">
                <select value={theme.countdownStyle} onChange={(e) => onUpdateTheme('countdownStyle', e.target.value as Theme['countdownStyle'])}>
                  <option value="both">Vòng tròn và thanh</option>
                  <option value="ring">Chỉ vòng tròn</option>
                  <option value="bar">Chỉ thanh tiến trình</option>
                </select>
              </Field>
            </div>
          )}

          {selected === 'kanji' && (
            <div className="field-grid">
              <NumberField
                label="Độ rộng nét viết"
                min={1}
                max={12}
                step="0.5"
                value={theme.strokeWidth}
                onChange={(val) => onUpdateTheme('strokeWidth', val)}
              />
              <Toggle
                label="Animation nét viết"
                checked={strokeAnimation}
                onChange={onToggleStrokeAnimation}
              />
            </div>
          )}

          {selected === 'options' && (
            <div className="field-grid">
              <Field label="Kiểu sắp xếp đáp án">
                <select value={theme.layout} onChange={(e) => onUpdateTheme('layout', e.target.value as Theme['layout'])}>
                  <option value="classic">1 cột dọc (Cổ điển)</option>
                  <option value="compact">2 cột ngang (Gọn giữa)</option>
                </select>
              </Field>
              <Field label="Màu đáp án đúng">
                <input type="color" value={theme.correctColor} onChange={(e) => onUpdateTheme('correctColor', e.target.value)} />
              </Field>
            </div>
          )}

          {selected === 'footer' && (
            <div className="field-grid">
              <Field label="Chữ Watermark">
                <input
                  value={theme.watermark}
                  maxLength={120}
                  onChange={(e) => onUpdateTheme('watermark', e.target.value)}
                />
              </Field>
              <Toggle
                label="Hiện nghĩa tiếng Việt"
                checked={theme.showMeaning}
                onChange={(checked) => onUpdateTheme('showMeaning', checked)}
              />
            </div>
          )}

          <p className="muted" style={{ margin: 0, fontSize: 11 }}>
            Mẹo: Bạn có thể bấm trực tiếp vào thành phần trên khung Live preview để kéo đổi vị trí hoặc kéo chấm tròn ở góc để phóng to / thu nhỏ ({defaultElementLayout.scale}% là cỡ chuẩn).
          </p>
        </div>
      ) : null}
    </div>
  )
}
