import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  children: ReactNode;
}

export function Button({
  variant = 'primary',
  className = '',
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  const base =
    'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55';
  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary:
      'bg-[var(--pafa-accent)] text-[var(--pafa-accent-fg)] hover:opacity-90 border border-transparent',
    secondary:
      'bg-[var(--pafa-bg-surface)] text-[var(--pafa-text-primary)] border border-[var(--pafa-border)] hover:bg-[var(--pafa-bg-subtle)]',
    ghost:
      'bg-transparent text-[var(--pafa-text-secondary)] hover:bg-[var(--pafa-bg-subtle)] hover:text-[var(--pafa-text-primary)] border border-transparent',
  };

  return (
    <button type={type} className={`${base} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-[var(--pafa-border)] bg-[var(--pafa-bg-surface)] p-4 ${className}`}
    >
      {children}
    </section>
  );
}

export type Tone = 'neutral' | 'success' | 'warning' | 'error';

export function StatusPill({
  tone,
  label,
}: {
  tone: Tone;
  label: string;
}) {
  const styles: Record<Tone, string> = {
    neutral:
      'bg-[var(--pafa-bg-subtle)] text-[var(--pafa-text-secondary)] border-[var(--pafa-border)]',
    success:
      'bg-[var(--pafa-success-bg)] text-[var(--pafa-success-fg)] border-transparent',
    warning:
      'bg-[var(--pafa-warn-bg)] text-[var(--pafa-warn-fg)] border-transparent',
    error:
      'bg-[var(--pafa-error-bg)] text-[var(--pafa-error-fg)] border-transparent',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[tone]}`}
    >
      {label}
    </span>
  );
}
