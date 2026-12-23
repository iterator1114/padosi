import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import logoDot from './assets/icons/logo-dot.svg'

/** Small building blocks matching the Figma components. Tokens come from index.css (@theme). */

type ButtonKind = 'primary' | 'secondary' | 'outline-brand' | 'danger' | 'danger-fill'
const buttonKinds: Record<ButtonKind, string> = {
  // Button / Btn Approve: indigo fill
  primary: 'bg-brand text-white hover:bg-brand-ink disabled:bg-line-strong',
  // Btn Reject / Btn Clear: white with a strong border
  secondary: 'bg-surface border border-line-strong text-ink hover:bg-canvas',
  // Export CSV: white, thicker border, brand text
  'outline-brand': 'bg-surface border-[1.5px] border-line-strong text-brand-ink hover:bg-brand-subtle',
  // Reject with reason / Remove from colony
  danger: 'bg-surface border border-danger text-danger hover:bg-danger-subtle',
  // Padosi team console: Reject (red fill)
  'danger-fill': 'bg-danger-strong text-white hover:bg-danger',
}

export function Button({
  kind = 'primary',
  full,
  busy,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; full?: boolean; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`text-button inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-4 whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-70 ${buttonKinds[kind]} ${full ? 'w-full' : ''} ${className}`}
    >
      {busy && (
        <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      )}
      {children}
    </button>
  )
}

type Tone = 'muted' | 'brand' | 'success' | 'danger' | 'accent'
const tones: Record<Tone, string> = {
  muted: 'bg-muted text-ink-2',
  brand: 'bg-brand-subtle text-brand-ink',
  success: 'bg-success-subtle text-success-ink',
  danger: 'bg-danger-subtle text-danger',
  accent: 'bg-accent-subtle text-accent-ink',
}

export function Chip({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`text-caption inline-flex shrink-0 rounded-full px-2.5 py-1 whitespace-nowrap ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

export function Avatar({ text, size = 32 }: { text: string; size?: 32 | 36 | 40 | 44 | 64 }) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`bg-brand-subtle text-brand-ink inline-flex shrink-0 items-center justify-center rounded-full ${size === 64 ? 'text-h2' : 'text-label'}`}
    >
      {text}
    </span>
  )
}

export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: () => void
  label: string
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-[14px] leading-none text-white ${checked ? 'bg-brand' : 'border-line-strong bg-surface border-[1.5px]'}`}
    >
      {checked && '✓'}
    </button>
  )
}

/** A Figma icon (SVG downloaded from the file). Size comes from the SVG itself. */
export function Icon({ src, alt = '' }: { src: string; alt?: string }) {
  return <img src={src} alt={alt} className="block shrink-0" />
}

/** "App icon / Padosi": kesariya tile, white प, indigo dot. */
export function AppIcon() {
  return (
    <span className="bg-marigold relative inline-flex size-9 shrink-0 items-center justify-center rounded-[8.25px]">
      <span className="font-body text-[20px] leading-none font-semibold text-white">प</span>
      <img src={logoDot} alt="" className="absolute top-[5.25px] left-[25.88px]" />
    </span>
  )
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`bg-surface border-line rounded-[18px] border p-5 ${className}`}>{children}</div>
}

export function Spinner() {
  return (
    <span className="border-brand inline-block size-6 animate-spin rounded-full border-2 border-t-transparent" />
  )
}

/** Error line under a form or above a table. */
export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-caption bg-danger-subtle text-danger rounded-[10px] px-3 py-2">
      {children}
    </p>
  )
}

/** True while the CSS media query matches, e.g. useMedia('(min-width: 1280px)'). */
export function useMedia(query: string) {
  const [match, setMatch] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const mq = matchMedia(query)
    const on = () => setMatch(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}
