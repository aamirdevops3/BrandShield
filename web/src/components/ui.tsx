import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Inbox, Loader2, Search, X } from "lucide-react";
import { label } from "../lib/format";

/* --------------------------------- Button --------------------------------- */

type ButtonTone = "primary" | "secondary" | "ghost" | "danger" | "dark";
type ButtonSize = "sm" | "md" | "lg";

const buttonTones: Record<ButtonTone, string> = {
  primary:
    "bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-800 disabled:bg-brand-300",
  secondary:
    "border border-slate-300 bg-white text-ink-800 shadow-sm hover:border-slate-400 hover:bg-slate-50 disabled:text-slate-400",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-ink-900 disabled:text-slate-300",
  danger: "bg-red-600 text-white shadow-sm hover:bg-red-700 disabled:bg-red-300",
  dark: "bg-ink-900 text-white shadow-sm hover:bg-ink-800 disabled:bg-slate-400",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-lg px-3 text-xs",
  md: "h-10 gap-2 rounded-lg px-4 text-sm",
  lg: "h-12 gap-2 rounded-xl px-5 text-sm",
};

export function Button({
  children,
  tone = "primary",
  size = "md",
  loading = false,
  className = "",
  type = "button",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: ButtonTone;
  size?: ButtonSize;
  loading?: boolean;
}) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-semibold transition disabled:cursor-not-allowed ${buttonTones[tone]} ${buttonSizes[size]} ${className}`}
      disabled={rest.disabled || loading}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/* ---------------------------------- Card ---------------------------------- */

export function Card({
  children,
  className = "",
  as: Tag = "div",
}: {
  children: React.ReactNode;
  className?: string;
  as?: React.ElementType;
}) {
  return <Tag className={`rounded-2xl border border-slate-200 bg-white shadow-card ${className}`}>{children}</Tag>;
}

export function CardHeader({
  title,
  description,
  actions,
  className = "",
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 ${className}`}>
      <div>
        <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
        {description && <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-500">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/* --------------------------------- Badges --------------------------------- */

type Tone = "teal" | "green" | "amber" | "red" | "slate" | "blue" | "violet" | "orange";

const tones: Record<Tone, string> = {
  teal: "bg-brand-50 text-brand-800 ring-brand-200",
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  slate: "bg-slate-100 text-slate-600 ring-slate-200",
  blue: "bg-sky-50 text-sky-800 ring-sky-200",
  violet: "bg-violet-50 text-violet-800 ring-violet-200",
  orange: "bg-orange-50 text-orange-800 ring-orange-200",
};

export function Badge({
  children,
  tone = "slate",
  className = "",
  dot = false,
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${tones[tone]} ${className}`}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" aria-hidden />}
      {children}
    </span>
  );
}

const statusTone = (value: string | null | undefined): Tone => {
  switch (value) {
    case "confirmed":
    case "ready":
    case "active":
    case "approved":
    case "action_taken":
    case "emailed":
      return "green";
    case "pending":
    case "needs_info":
    case "more_info_requested":
    case "processing":
      return "amber";
    case "false_positive":
    case "duplicate":
    case "closed":
    case "cancelled":
      return "slate";
    case "authorized":
      return "blue";
    case "escalated":
    case "high":
    case "rejected":
    case "email_failed":
      return "red";
    case "submitted":
    case "submission_unconfirmed":
    case "acknowledged":
      return "teal";
    case "trialing":
      return "violet";
    case "suspended":
    case "past_due":
      return "orange";
    default:
      return "teal";
  }
};

export function StatusBadge({ value, className = "" }: { value: string | null | undefined; className?: string }) {
  return (
    <Badge tone={statusTone(value)} className={className} dot>
      {label(value)}
    </Badge>
  );
}

export function MockBadge({ className = "" }: { className?: string }) {
  return (
    <span
      title="Simulated mock provider result. Not a real internet finding."
      className={`inline-flex items-center rounded border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-700 ${className}`}
    >
      Mock
    </span>
  );
}

/* --------------------------------- Inputs --------------------------------- */

export function Field({
  label: fieldLabel,
  hint,
  error,
  children,
  className = "",
  htmlFor,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  children: React.ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>
        {fieldLabel}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs leading-relaxed text-slate-500">{hint}</p>}
      {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`field ${props.className ?? ""}`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`field min-h-24 ${props.className ?? ""}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`field ${props.className ?? ""}`} />;
}

export function SearchInput({
  value,
  onChange,
  placeholder = "Search…",
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="field pl-9"
        aria-label={placeholder}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
          aria-label="Clear search"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/* --------------------------------- Modal ---------------------------------- */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the latest onClose without making it an effect dependency: callers pass a new inline function on every
  // render, which would re-run the effect on each keystroke and pull focus out of the field being typed in.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.setTimeout(() => ref.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-950/50 p-2 backdrop-blur-sm sm:p-4">
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Dialog"}
        className={`flex max-h-[calc(100dvh-1rem)] w-full flex-col sm:max-h-[calc(100dvh-2rem)] ${width} rounded-2xl border border-slate-200 bg-white shadow-lift animate-fade-in`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-ink-900">{title}</h2>
            {description && <div className="mt-1 text-xs leading-relaxed text-slate-500">{description}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------------------------- Misc ---------------------------------- */

export function Spinner({ className = "" }: { className?: string }) {
  return <Loader2 className={`h-5 w-5 animate-spin text-brand-600 ${className}`} aria-label="Loading" />;
}

export function LoadingBlock({ label: text = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-200 bg-white/60 px-6 py-14 text-sm text-slate-500">
      <Spinner />
      {text}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50/60 px-6 py-10 text-center">
      <AlertCircle className="h-6 w-6 text-red-600" aria-hidden />
      <p className="max-w-lg text-sm text-red-800">{message}</p>
      {onRetry && (
        <Button tone="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-14 text-center">
      <div className="mb-4 rounded-2xl bg-sand-100 p-3 text-slate-500">{icon ?? <Inbox className="h-6 w-6" aria-hidden />}</div>
      <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
      {description && <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-brand-700">{eyebrow}</p>}
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900 sm:text-[28px]">{title}</h1>
        {description && <div className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-500">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Tabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: string; label: string; count?: number }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            value === tab.id ? "bg-gradient-to-r from-cyan-500 via-indigo-500 to-violet-500 text-white shadow-[0_4px_16px_-4px_rgba(99,102,241,0.7)]" : "text-slate-500 hover:bg-slate-100 hover:text-ink-900"
          }`}
        >
          {tab.label}
          {typeof tab.count === "number" && (
            <span className={`ml-1.5 ${value === tab.id ? "text-white/70" : "text-slate-400"}`}>{tab.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, max, tone = "teal" }: { value: number; max: number; tone?: "teal" | "amber" | "red" }) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  const colour = tone === "red" ? "bg-red-500" : tone === "amber" ? "bg-amber-500" : "bg-brand-500";
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full ${colour}`} style={{ width: `${Math.max(2, ratio * 100)}%` }} />
    </div>
  );
}

export function Definition({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{term}</dt>
      <dd className="mt-0.5 text-sm text-slate-700">{children}</dd>
    </div>
  );
}

export function InfoNote({
  tone = "slate",
  title,
  children,
  icon,
  className = "",
}: {
  tone?: "slate" | "amber" | "teal" | "red";
  title?: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  const classes = {
    slate: "border-slate-200 bg-slate-50 text-slate-700",
    amber: "info-amber border-amber-200 bg-amber-50 text-amber-900",
    teal: "info-teal border-brand-200 bg-brand-50/70 text-brand-900",
    red: "border-red-200 bg-red-50 text-red-900",
  }[tone];
  return (
    <div className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${classes} ${className}`}>
      {title && <p className="mb-1 text-[11px] font-bold uppercase tracking-wide">{title}</p>}
      <div className="flex items-start gap-2">
        {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function CopyButton({ text, label: textLabel = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      tone="secondary"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "Copied" : textLabel}
    </Button>
  );
}
