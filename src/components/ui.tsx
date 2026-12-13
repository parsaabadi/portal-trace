"use client";

import { useState } from "react";

// Shared controls, so every button and input has the same height, radius,
// hover transition and keyboard focus ring.

export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const cardClass = "rounded-lg border border-slate-200 bg-white";

export const inputClass =
  "h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 transition-colors " +
  "placeholder:text-slate-500 hover:border-slate-400 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent";

const BUTTON_VARIANT = {
  primary: "bg-slate-900 text-white hover:bg-slate-700 disabled:bg-slate-100 disabled:text-slate-500",
  secondary: "border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:text-slate-500",
};

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON_VARIANT };

export function Button({ variant = "secondary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex h-8 shrink-0 items-center justify-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed ${BUTTON_VARIANT[variant]} ${focusRing} ${className}`}
      {...props}
    />
  );
}

export function CopyButton({ text, label = "Copy" }: { text: () => string; label?: string }) {
  const [feedback, setFeedback] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      setFeedback("Copied");
    } catch {
      setFeedback("Copy was blocked");
    }
    setTimeout(() => setFeedback(null), 1500);
  }

  return (
    <Button onClick={copy}>
      <span aria-live="polite">{feedback ?? label}</span>
    </Button>
  );
}

/** HTTP method as neutral monospace text. Color is kept for status, so only DELETE stands out. */
export function Method({ method }: { method: string }) {
  const tone = method === "GET" ? "text-slate-500" : method === "DELETE" ? "text-red-700" : "text-slate-900";
  return <span className={`inline-block w-12 shrink-0 font-mono text-xs leading-5 font-semibold ${tone}`}>{method}</span>;
}
