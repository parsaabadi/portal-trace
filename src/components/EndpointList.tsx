import type { Endpoint } from "@/lib/analyze";
import type { Explanation } from "@/lib/catalog";
import { cardClass, Method } from "./ui";

interface Props {
  endpoints: Endpoint[];
  explanation?: Explanation;
  selectedId: string;
  onSelect: (id: string) => void;
}

export function EndpointList({ endpoints, explanation, selectedId, onSelect }: Props) {
  const names = new Map(explanation?.endpoints.map((e) => [e.endpointId, e.name]));
  const recommended = new Set(explanation?.candidates.map((c) => c.endpointId));

  return (
    <ol className={`${cardClass} self-start overflow-y-auto lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)]`}>
      {endpoints.map((endpoint, index) => {
        const selected = endpoint.id === selectedId;
        const failed = endpoint.statuses.some((status) => status === 0 || status >= 400);
        // Always present, so rows keep their height when AI names arrive.
        const facts = [
          names.get(endpoint.id),
          endpoint.callCount === 1 ? "1 call" : `${endpoint.callCount} calls`,
          endpoint.kind === "form" ? "form post" : endpoint.kind === "page" ? "page" : undefined,
        ].filter(Boolean);

        return (
          <li key={endpoint.id} className="border-b border-slate-200 last:border-b-0">
            <button
              type="button"
              aria-current={selected}
              onClick={() => onSelect(endpoint.id)}
              className={`flex w-full gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                selected ? "bg-accent-soft shadow-[inset_2px_0_0_var(--color-accent)]" : "hover:bg-slate-50"
              }`}
            >
              <span className="w-4 shrink-0 text-right font-mono text-xs leading-5 text-slate-500 tabular-nums">{index + 1}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex items-start">
                  <Method method={endpoint.method} />
                  <span className="min-w-0 font-mono text-[13px] leading-5 break-all text-slate-900">
                    {endpoint.path}
                    {endpoint.discriminator && (
                      <span className="text-slate-600">
                        {" "}
                        [{endpoint.discriminator.name}={endpoint.discriminator.value}]
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-slate-600">
                  <span>{facts.join(" · ")}</span>
                  {recommended.has(endpoint.id) && <Chip className="bg-accent text-white">Recommended</Chip>}
                  {endpoint.markersInRequest.length > 0 && <Chip className="bg-slate-200 text-slate-800">marker sent</Chip>}
                  {endpoint.markersInRequest.length === 0 && endpoint.markersInResponse.length > 0 && (
                    <Chip className="bg-slate-100 text-slate-700">marker in response</Chip>
                  )}
                  {failed && <span className="font-medium text-red-700">failed</span>}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Chip({ children, className }: { children: React.ReactNode; className: string }) {
  return <span className={`rounded px-1.5 font-medium ${className}`}>{children}</span>;
}
