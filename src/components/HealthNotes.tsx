import type { HealthNote } from "@/lib/health";
import { cardClass } from "./ui";

const MARKER: Record<HealthNote["level"], string> = {
  error: "bg-red-600",
  warning: "bg-amber-500",
  info: "bg-slate-300",
};

const TEXT: Record<HealthNote["level"], string> = {
  error: "font-medium text-slate-900",
  warning: "text-slate-900",
  info: "text-slate-600",
};

/** Problems with the capture itself, in one quiet block: warnings first, background notes muted. */
export function HealthNotes({ notes }: { notes: HealthNote[] }) {
  if (notes.length === 0) return null;
  return (
    <section aria-label="Capture health" className={`${cardClass} px-5 py-3`}>
      <ul className="flex flex-col gap-1.5">
        {notes.map((note, index) => (
          <li key={index} className={`flex gap-2.5 text-[13px] leading-5 ${TEXT[note.level]}`}>
            <span aria-hidden className={`mt-[7px] size-1.5 shrink-0 rounded-full ${MARKER[note.level]}`} />
            <span>
              {note.level !== "info" && <span className="sr-only">{note.level === "error" ? "Problem: " : "Warning: "}</span>}
              {note.message}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
