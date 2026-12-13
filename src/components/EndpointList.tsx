import type { Endpoint } from "@/lib/analyze";
import type { Explanation } from "@/lib/catalog";
import { MethodBadge } from "./MethodBadge";

interface Props {
  endpoints: Endpoint[];
  explanation?: Explanation;
  selectedId: string;
  onSelect: (id: string) => void;
}

export function EndpointList({ endpoints, explanation, selectedId, onSelect }: Props) {
  const names = new Map(explanation?.endpoints.map((e) => [e.endpointId, e.name]));
  const picks = new Set(explanation?.candidates.map((c) => c.endpointId));

  return (
    <ul className="flex max-h-[70vh] flex-col self-start overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
      {endpoints.map((endpoint) => {
        const selected = endpoint.id === selectedId;
        return (
          <li key={endpoint.id} className="border-b border-slate-100 last:border-b-0">
            <button
              type="button"
              aria-current={selected}
              onClick={() => onSelect(endpoint.id)}
              className={`flex w-full flex-col gap-1 px-3 py-2.5 text-left ${selected ? "bg-indigo-50" : "hover:bg-slate-50"}`}
            >
              <span className="flex items-start gap-2">
                <MethodBadge method={endpoint.method} />
                <span className="min-w-0 break-all font-mono text-xs text-slate-900">
                  {endpoint.path}
                  {endpoint.discriminator && (
                    <span className="text-indigo-700"> [{endpoint.discriminator.name}={endpoint.discriminator.value}]</span>
                  )}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5 pl-16 text-[11px] text-slate-500">
                {names.get(endpoint.id) && <span className="text-xs text-slate-700">{names.get(endpoint.id)}</span>}
                {picks.has(endpoint.id) && <Chip className="bg-indigo-100 text-indigo-800">AI pick</Chip>}
                {endpoint.markersInRequest.length > 0 && <Chip className="bg-emerald-100 text-emerald-800">marker sent</Chip>}
                {endpoint.markersInRequest.length === 0 && endpoint.markersInResponse.length > 0 && (
                  <Chip className="bg-slate-100 text-slate-700">marker in response</Chip>
                )}
                {endpoint.kind !== "api" && <Chip className="bg-slate-100 text-slate-700">{endpoint.kind === "form" ? "form post" : "page"}</Chip>}
                {endpoint.statuses.some((s) => s === 0 || s >= 400) && <Chip className="bg-red-100 text-red-800">failed</Chip>}
                {endpoint.callCount > 1 && <span>×{endpoint.callCount}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Chip({ children, className }: { children: React.ReactNode; className: string }) {
  return <span className={`rounded px-1.5 py-0.5 font-medium ${className}`}>{children}</span>;
}
