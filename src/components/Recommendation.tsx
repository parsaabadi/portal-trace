import type { Analysis } from "@/lib/analyze";
import type { Explanation } from "@/lib/catalog";
import { title } from "@/lib/markdown";
import { cardClass, focusRing } from "./ui";

export type AiState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; explanation: Explanation }
  | { status: "unavailable"; message: string };

export function Recommendation({ ai, analysis, onSelect }: { ai: AiState; analysis: Analysis; onSelect: (id: string) => void }) {
  if (ai.status === "idle") {
    return <Status>Describe the workflow and press Analyze for an AI recommendation. Endpoints below use the built-in ranking.</Status>;
  }
  if (ai.status === "loading") {
    return (
      <Status>
        <span aria-hidden className="mr-2.5 inline-block size-1.5 animate-pulse rounded-full bg-accent align-middle" />
        Ranking endpoints against the workflow…
      </Status>
    );
  }
  if (ai.status === "unavailable") {
    return (
      <Status>
        <span className="font-medium text-slate-900">AI ranking unavailable.</span> Endpoints below use the built-in ranking.{" "}
        <span className="text-slate-600">{ai.message}</span>
      </Status>
    );
  }

  const { candidates, integrationNotes } = ai.explanation;
  return (
    <section className={`${cardClass} p-5`}>
      <div className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {candidates.length > 0 ? "Recommended call" : "No call matches this workflow"}
          </h2>
          <ol className="mt-3 flex flex-col gap-3">
            {candidates.map((candidate, index) => {
              const endpoint = analysis.endpoints.find((e) => e.id === candidate.endpointId);
              if (!endpoint) return null;
              return (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => onSelect(endpoint.id)}
                    className={`rounded text-left font-mono text-[13px] font-medium break-all text-accent underline-offset-2 hover:underline ${focusRing}`}
                  >
                    {title(endpoint)}
                  </button>
                  <p className="mt-1 text-sm leading-6 text-slate-700">
                    {candidate.reasoning} <span className="whitespace-nowrap text-slate-600">({candidate.confidence} confidence)</span>
                  </p>
                </li>
              );
            })}
          </ol>
        </div>
        {integrationNotes.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Integration notes</h3>
            <ul className="mt-3 list-disc space-y-1.5 pl-4 text-[13px] leading-5 text-slate-700 marker:text-slate-400">
              {integrationNotes.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <p className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-600">
        Written by an AI model from endpoint structure alone: methods, paths, field names and types. It has not seen field values,
        so verify it against the details below.
      </p>
    </section>
  );
}

function Status({ children }: { children: React.ReactNode }) {
  return (
    <section role="status" className={`${cardClass} px-5 py-3 text-[13px] leading-5 text-slate-700`}>
      {children}
    </section>
  );
}
