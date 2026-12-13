"use client";

import { Fragment, useState } from "react";
import type { Endpoint } from "@/lib/analyze";

export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const cardClass = "rounded-lg border border-slate-200 bg-white";

// 16px text on small screens: iOS zooms the page when a smaller input is focused.
export const inputClass =
  "h-8 w-full rounded-md border border-control bg-white px-2.5 text-base text-slate-900 transition-colors sm:text-sm " +
  "placeholder:text-slate-500 hover:border-slate-600 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent";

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
      setFeedback("Blocked");
    }
    setTimeout(() => setFeedback(null), 1500);
  }

  // Label, feedback and the longest feedback text share one grid cell, so the button keeps its width when the text changes.
  return (
    <Button onClick={copy}>
      <span className="grid justify-items-center">
        <span aria-hidden className="invisible col-start-1 row-start-1">
          Blocked
        </span>
        <span className={`col-start-1 row-start-1 ${feedback ? "invisible" : ""}`}>{label}</span>
        <span aria-live="polite" className="col-start-1 row-start-1">
          {feedback}
        </span>
      </span>
    </Button>
  );
}

/**
 * Method, path and operation name: how an endpoint is shown everywhere.
 * Method is neutral monospace (color is kept for status, so only DELETE stands
 * out), and the path may wrap after any slash rather than mid-word.
 */
export function EndpointTitle({ endpoint, className = "" }: { endpoint: Endpoint; className?: string }) {
  const { method, path, discriminator, redirected } = endpoint;
  const tone = method === "GET" ? "text-slate-500" : method === "DELETE" ? "text-red-700" : "text-slate-900";
  return (
    <span className={`flex items-start font-mono leading-5 ${className}`}>
      <span className={`w-12 shrink-0 text-xs leading-5 font-semibold ${tone}`}>{method}</span>{" "}
      <span className="min-w-0 wrap-anywhere">
        {redirected && <span title="Redirected to this address; the address it was sent to is not in the capture">→ </span>}
        {path.split("/").map((segment, index) => (
          <Fragment key={index}>
            {index > 0 && "/"}
            {index > 0 && <wbr />}
            {segment}
          </Fragment>
        ))}
        {discriminator && (
          <span className="font-normal text-slate-600">
            {" "}
            <wbr />[{discriminator.name}={discriminator.value}]
          </span>
        )}
      </span>
    </span>
  );
}
