"use client";

import { useState } from "react";

export function CopyButton({ text, label = "Copy" }: { text: () => string; label?: string }) {
  const [state, setState] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text());
          setState("Copied");
        } catch {
          setState("Copy blocked by browser");
        }
        setTimeout(() => setState(null), 1500);
      }}
    >
      <span aria-live="polite">{state ?? label}</span>
    </button>
  );
}
