"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "destructive" | "destructive-solid";
  size?: "default" | "sm" | "icon";
}

export function Button({
  variant = "secondary",
  size = "default",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  const sizeCls = size === "sm" ? "sp-btn-sm" : size === "icon" ? "sp-btn-icon" : "";
  return (
    <button
      type={type}
      className={`sp-btn sp-btn-${variant} ${sizeCls} ${className}`.trim()}
      {...props}
    />
  );
}

export function Pill({
  color,
  tint,
  dot = true,
  children,
}: {
  color: string;
  tint: string;
  dot?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span className="sp-pill" style={{ background: tint, color }}>
      {dot && <span className="sp-dot" style={{ background: color }} aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Card({
  elevated = false,
  dense = false,
  className = "",
  style,
  children,
}: {
  elevated?: boolean;
  dense?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`sp-card ${dense ? "sp-card-dense" : ""} ${elevated ? "sp-card-elevated" : ""} ${className}`.trim()}
      style={style}
    >
      {children}
    </div>
  );
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
}: {
  items: { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="sp-tabs" role="tablist" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.value}
          role="tab"
          type="button"
          aria-selected={value === item.value}
          data-active={value === item.value ? "true" : "false"}
          className="sp-tab"
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const show = () => {
    timerRef.current = window.setTimeout(() => setOpen(true), 150);
  };

  const hide = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen(false);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <span
      className="sp-tooltip-wrap"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {open && (
        <span role="tooltip" className="sp-tooltip-box">
          {label}
        </span>
      )}
    </span>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sp-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="sp-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
            {title}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close dialog">
            <X size={16} strokeWidth={1.5} />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sp-drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="sp-drawer anim-detail" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
            {title}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel">
            <X size={16} strokeWidth={1.5} />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export interface ToastMessage {
  id: number;
  text: string;
  tone?: "neutral" | "approve" | "block";
}

export function ToastHost({ items }: { items: ToastMessage[] }) {
  return (
    <div className="sp-toast-host" aria-live="polite" aria-atomic="true">
      {items.map((t) => {
        const dotColor =
          t.tone === "approve"
            ? "var(--approve)"
            : t.tone === "block"
              ? "var(--block)"
              : "var(--text-tertiary)";
        return (
          <div key={t.id} className="sp-toast anim-crossfade">
            <span className="sp-dot" style={{ background: dotColor }} aria-hidden="true" />
            <span>{t.text}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Skeleton({
  width = "100%",
  height = 16,
}: {
  width?: number | string;
  height?: number | string;
}) {
  return <div className="sp-skeleton" style={{ width, height }} aria-hidden="true" />;
}

export function EmptyState({
  message,
  actionLabel,
  onAction,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div style={{ padding: "32px 16px", textAlign: "left", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13, lineHeight: "20px", color: "var(--text-secondary)" }}>
        {message}
      </p>
      {actionLabel && onAction && (
        <Button variant="secondary" size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div style={{ padding: "24px", background: "var(--bg-surface)", borderRadius: "var(--r-md)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
      <p style={{ margin: 0, fontSize: 13, lineHeight: "20px", color: "var(--text-secondary)" }}>
        {message}
      </p>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

export function CountUpNumber({
  target,
  decimals = 0,
  suffix = "",
  runKey,
}: {
  target: number;
  decimals?: number;
  suffix?: string;
  runKey: string;
}) {
  const [display, setDisplay] = useState(target);
  const animatedOnceRef = useRef<string | null>(null);

  useEffect(() => {
    if (animatedOnceRef.current === runKey) {
      setDisplay(target);
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      animatedOnceRef.current = runKey;
      setDisplay(target);
      return;
    }
    animatedOnceRef.current = runKey;
    const duration = 600;
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(target * eased);
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        setDisplay(target);
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [target, runKey]);

  const formatted =
    decimals > 0
      ? display.toFixed(decimals)
      : new Intl.NumberFormat("en-US").format(Math.round(display));

  return (
    <span className="tabular">
      {formatted}
      {suffix}
    </span>
  );
}
