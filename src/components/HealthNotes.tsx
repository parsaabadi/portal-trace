import type { HealthNote } from "@/lib/health";

const STYLE: Record<HealthNote["level"], { box: string; label: string }> = {
  error: { box: "border-red-200 bg-red-50 text-red-900", label: "Problem" },
  warning: { box: "border-amber-200 bg-amber-50 text-amber-900", label: "Check" },
  info: { box: "border-slate-200 bg-white text-slate-600", label: "Note" },
};

export function HealthNotes({ notes }: { notes: HealthNote[] }) {
  if (notes.length === 0) return null;
  return (
    <section aria-label="Capture health">
      <ul className="flex flex-col gap-1.5">
        {notes.map((note, index) => (
          <li key={index} className={`rounded-md border px-3 py-2 text-sm ${STYLE[note.level].box}`}>
            <span className="mr-2 text-xs font-semibold uppercase tracking-wide">{STYLE[note.level].label}</span>
            {note.message}
          </li>
        ))}
      </ul>
    </section>
  );
}
