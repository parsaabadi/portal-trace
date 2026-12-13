import type { Analysis } from "@/lib/analyze";
import { title } from "@/lib/markdown";
import type { AiState } from "./Workbench";

const CONFIDENCE: Record<string, string> = {
  high: "bg-emerald-100 text-emerald-800",
  medium: "bg-amber-100 text-amber-800",
  low: "bg-slate-100 text-slate-700",
};

export function Recommendation({ ai, analysis, onSelect }: { ai: AiState; analysis: Analysis; onSelect: (id: string) => void }) {
  if (ai.status === "idle") {
    return <Panel>Describe the workflow and press Analyze to have the AI pick the call. Endpoints below use the built-in ranking.</Panel>;
  }
  if (ai.status === "loading") return <Panel>Asking the AI which call implements the workflow…</Panel>;
  if (ai.status === "unavailable") return <Panel tone="warning">{ai.message}</Panel>;

  const { candidates, integrationNotes } = ai.explanation;
  return (
    <section className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4">
      <h2 className="text-sm font-semibold text-slate-900">
        {candidates.length > 0 ? "Most likely call for this workflow" : "The AI found no call that matches this workflow"}
      </h2>
      <ol className="mt-2 flex flex-col gap-2">
        {candidates.map((candidate, index) => {
          const endpoint = analysis.endpoints.find((e) => e.id === candidate.endpointId);
          if (!endpoint) return null;
          return (
            <li key={index}>
              <button type="button" onClick={() => onSelect(endpoint.id)} className="text-left font-mono text-sm font-medium text-indigo-800 hover:underline">
                {title(endpoint)}
              </button>
              <span className={`ml-2 rounded px-1.5 py-0.5 text-[11px] font-medium ${CONFIDENCE[candidate.confidence]}`}>
                {candidate.confidence} confidence
              </span>
              <p className="text-sm text-slate-700">{candidate.reasoning}</p>
            </li>
          );
        })}
      </ol>
      {integrationNotes.length > 0 && (
        <>
          <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Integration notes</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
            {integrationNotes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 text-xs text-slate-500">AI-generated from endpoint structure only. Verify against the details below.</p>
    </section>
  );
}

function Panel({ children, tone }: { children: React.ReactNode; tone?: "warning" }) {
  const color = tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-600";
  return (
    <section role="status" className={`rounded-lg border px-4 py-3 text-sm ${color}`}>
      {children}
    </section>
  );
}
