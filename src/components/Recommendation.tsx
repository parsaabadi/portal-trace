import type { Analysis } from "@/lib/analyze";
import type { Explanation } from "@/lib/catalog";
import { cardClass, EndpointTitle, focusRing } from "./ui";

export type AiState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; explanation: Explanation }
  | { status: "unavailable"; message: string };

export function Recommendation({ ai, analysis, onSelect }: { ai: AiState; analysis: Analysis; onSelect: (id: string) => void }) {
  if (ai.status === "idle") {
    return <Status>Describe the workflow and press Analyze for an AI recommendation. The list uses the built-in ranking.</Status>;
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
        <span className="font-medium text-slate-900">AI ranking unavailable.</span> The list uses the built-in ranking.{" "}
        {ai.message}
      </Status>
    );
  }

  const { candidates, integrationNotes } = ai.explanation;
  return (
    <section className={`${cardClass} divide-y divide-slate-200`}>
      <div className="p-5">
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
                  className={`rounded text-left underline-offset-2 hover:underline ${focusRing}`}
                >
                  <EndpointTitle endpoint={endpoint} className="text-[13px] font-medium text-accent" />
                </button>
                <p className="mt-1 max-w-prose text-sm leading-6 text-slate-700">
                  {candidate.reasoning}
                  {/* The model reports "high" for nearly everything, so only doubt is worth showing. */}
                  {candidate.confidence !== "high" && <span className="text-slate-600"> ({candidate.confidence} confidence)</span>}
                </p>
              </li>
            );
          })}
        </ol>
      </div>
      {integrationNotes.length > 0 && (
        <div className="p-5">
          <h3 className="text-[13px] font-semibold text-slate-900">Integration notes</h3>
          <ul className="mt-2 max-w-prose list-disc space-y-1.5 pl-4 text-[13px] leading-5 text-slate-700 marker:text-slate-400">
            {integrationNotes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="px-5 py-3 text-xs leading-5 text-slate-600">
        Written by an AI model from a summary of each endpoint: method, path, operation name, field names and types, status codes.
        It has not seen request or response values. Verify it against the endpoint details.
      </p>
    </section>
  );
}

function Status({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className={`${cardClass} px-5 py-3 text-[13px] leading-5 text-slate-600`}>
      {children}
    </p>
  );
}
