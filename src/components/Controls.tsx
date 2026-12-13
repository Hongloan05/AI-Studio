import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, LoaderCircle } from 'lucide-react'

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'panel ' + className}>{children}</section>
}

export function PanelTitle({ icon, title, detail, action }: { icon?: ReactNode; title: string; detail?: string; action?: ReactNode }) {
  return <div className="panel-heading">
    <div className="panel-heading-label">
      {icon && <span className="panel-icon">{icon}</span>}
      <div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>
    </div>
    {action}
  </div>
}

export function PageTitle({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <header className="page-heading">
    <div><h1>{title}</h1><p>{detail}</p></div>
    {action}
  </header>
}

type ButtonProps = ComponentPropsWithoutRef<'button'> & { busy?: boolean; variant?: 'primary' | 'secondary' | 'quiet' | 'danger' }

export function Button({ busy, variant = 'secondary', className = '', disabled, type = 'button', children, ...props }: ButtonProps) {
  return <button {...props} type={type} disabled={disabled || busy} className={'button button-' + variant + ' ' + className}>
    {busy && <LoaderCircle aria-hidden className="spin" size={16} />}
    {children}
  </button>
}

export function Message({ children, tone = 'error' }: { children?: ReactNode; tone?: 'error' | 'warning' | 'success' }) {
  if (!children) return null
  return <div className={'message message-' + tone} role={tone === 'error' ? 'alert' : 'status'}>
    {tone === 'success' ? <CheckCircle2 size={17} aria-hidden /> : <AlertCircle size={17} aria-hidden />}
    <div>{children}</div>
  </div>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function NumberField({ label, value, onChange, ...props }: Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'onChange'> & { label: string; value: number; onChange: (value: number) => void }) {
  return <Field label={label}><input {...props} type="number" value={value} onChange={(event) => onChange(event.target.valueAsNumber || 0)} /></Field>
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="toggle-row">
    <span>{label}</span>
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span className="toggle" aria-hidden />
  </label>
}

export function EmptyState({ icon, title, detail }: { icon: ReactNode; title: string; detail?: string }) {
  return <div className="empty-state"><span>{icon}</span><h3>{title}</h3>{detail && <p>{detail}</p>}</div>
}

export function CollapsiblePanel({
  icon,
  title,
  detail,
  action,
  defaultOpen = false,
  className = '',
  children,
}: {
  icon?: ReactNode
  title: string
  detail?: string
  action?: ReactNode
  defaultOpen?: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Panel className={'stack ' + className}>
      <PanelTitle
        icon={icon}
        title={title}
        detail={detail}
        action={
          <div className="batch-header-actions">
            {action}
            <Button
              variant="quiet"
              className="batch-card-toggle"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              title={open ? 'Thu gọn mục ' + title : 'Xổ ra mục ' + title}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {open ? 'Thu gọn' : 'Xổ ra'}
            </Button>
          </div>
        }
      />
      {open && children}
    </Panel>
  )
}
