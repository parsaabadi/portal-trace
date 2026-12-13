import type { Analysis } from "@/lib/analyze";
import { Explanation, MAX_CATALOG_ENDPOINTS } from "@/lib/catalog";
import { cardClass, EndpointTitle, focusRing } from "./ui";

export type MatchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; explanation: Explanation }
  | { status: "unavailable"; reason: string };

const LIST_ORDER = "The list puts calls that sent a marker first, then writes.";

interface Props {
  match: MatchState;
  analysis: Analysis;
  onSelect: (id: string) => void;
}

export function Recommendation({ match, analysis, onSelect }: Props) {
  const done = match.status === "done";
  // One status element stays mounted through every state, so a screen reader hears the result when it arrives.
  return (
    <>
      <p role="status" className={done ? "sr-only" : `${cardClass} px-5 py-3 text-[13px] leading-5 text-slate-600`}>
        {match.status === "idle" && <>Describe the workflow and press Analyze to match it to an endpoint. {LIST_ORDER}</>}
        {match.status === "loading" && (
          <>
            <span aria-hidden className="mr-2.5 inline-block size-1.5 rounded-full bg-accent align-middle motion-safe:animate-pulse" />
            Matching endpoints to the workflow…
          </>
        )}
        {match.status === "unavailable" && (
          <>
            <span className="font-medium text-slate-900">Workflow matching is unavailable.</span> {match.reason} {LIST_ORDER}
          </>
        )}
        {done && announcement(match.explanation, analysis)}
      </p>
      {done && <Result explanation={match.explanation} analysis={analysis} onSelect={onSelect} />}
    </>
  );
}

function heading(count: number): string {
  return count === 0 ? "No matching call found" : count === 1 ? "Most likely call" : "Most likely calls";
}

function announcement({ candidates }: Explanation, analysis: Analysis): string {
  const first = analysis.endpoints.find((e) => e.id === candidates[0]?.endpointId);
  return first ? `${heading(candidates.length)}: ${first.method} ${first.path}` : heading(0);
}

function Result({ explanation, analysis, onSelect }: { explanation: Explanation } & Omit<Props, "match">) {
  const { candidates, integrationNotes } = explanation;
  const total = analysis.endpoints.length;
  return (
    <section className={`${cardClass} divide-y divide-slate-200`}>
      <div className="p-5">
        <h2 className="text-base font-semibold text-slate-900">{heading(candidates.length)}</h2>
        {candidates.length === 0 && integrationNotes.length === 0 && (
          <p className="mt-2 max-w-prose text-[13px] leading-5 text-slate-700">
            None of the endpoints fits the workflow as described. {LIST_ORDER}
          </p>
        )}
        <ol className="mt-3 flex flex-col gap-3 empty:hidden">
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
                  {/* High is the usual answer, so only doubt is shown. */}
                  {candidate.confidence !== "high" && <span className="text-slate-600"> ({candidate.confidence} confidence)</span>}
                </p>
              </li>
            );
          })}
        </ol>
        {total > MAX_CATALOG_ENDPOINTS && (
          <p className="mt-3 text-xs leading-5 text-slate-600">
            Chosen from the first {MAX_CATALOG_ENDPOINTS} of {total} endpoints in the list.
          </p>
        )}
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
    </section>
  );
}
