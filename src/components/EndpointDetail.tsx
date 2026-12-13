"use client";

import { useState } from "react";
import type { Endpoint } from "@/lib/analyze";
import { formatShape } from "@/lib/shape";
import { toCurl, toFetch } from "@/lib/snippet";
import { CopyButton } from "./CopyButton";
import { MethodBadge } from "./MethodBadge";

interface Props {
  endpoint: Endpoint;
  described?: { name: string; purpose: string };
}

export function EndpointDetail({ endpoint, described }: Props) {
  const [language, setLanguage] = useState<"fetch" | "curl">("fetch");
  const [values, setValues] = useState<"example" | "template">("example");

  const request = values === "example" ? endpoint.example : endpoint.template;
  const snippet = language === "fetch" ? toFetch(request) : toCurl(request);

  return (
    <article className="flex min-w-0 flex-col gap-5 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <header className="flex flex-col gap-1.5">
        <div className="flex items-start gap-2">
          <MethodBadge method={endpoint.method} />
          <h3 className="min-w-0 break-all font-mono text-sm font-semibold text-slate-900">
            {endpoint.path}
            {endpoint.discriminator && (
              <span className="text-indigo-700"> [{endpoint.discriminator.name}={endpoint.discriminator.value}]</span>
            )}
          </h3>
        </div>
        {described && (
          <p className="text-sm text-slate-700">
            <span className="font-medium text-slate-900">{described.name}.</span> {described.purpose}
          </p>
        )}
        <p className="text-xs text-slate-500">
          {endpoint.host} · seen {endpoint.callCount}× · status {endpoint.statuses.join(", ")}
          {endpoint.markersInRequest.length > 0 && ` · request contains ${endpoint.markersInRequest.join(", ")}`}
          {endpoint.markersInResponse.length > 0 && ` · response contains ${endpoint.markersInResponse.join(", ")}`}
        </p>
      </header>

      {endpoint.auth.length > 0 && (
        <Section title="Authentication">
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-slate-700">
            {endpoint.auth.map((signal, index) => (
              <li key={index}>{signal.detail}</li>
            ))}
          </ul>
        </Section>
      )}

      {endpoint.prerequisites.length > 0 && (
        <Section title="Values issued by earlier calls" hint="Fetch these first: the request reuses a value the server returned earlier.">
          <table className="w-full text-left text-sm">
            <tbody>
              {endpoint.prerequisites.map((p, index) => (
                <tr key={index} className="border-t border-slate-100 align-top first:border-t-0">
                  <td className="py-1 pr-3 font-mono text-xs text-slate-900">{p.usedIn}</td>
                  <td className="py-1 pr-3 font-mono text-xs text-slate-500">{p.preview}</td>
                  <td className="py-1 text-xs text-slate-700">
                    {p.source ? (
                      <>
                        from <span className="font-mono">{p.source.method} {p.source.path}</span>
                      </>
                    ) : (
                      <span className="text-amber-800">source not in this capture (issued before recording, or in a removed cookie)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {endpoint.query && (
        <Section title="Query parameters">
          <Code text={formatShape(endpoint.query)} />
        </Section>
      )}
      {endpoint.requestBody && (
        <Section title={`Request body · ${endpoint.requestBody.contentType}`}>
          {endpoint.requestBody.shape ? <Code text={formatShape(endpoint.requestBody.shape)} /> : <Muted>Not JSON or form data; structure not analyzed.</Muted>}
        </Section>
      )}
      <Section title={`Response · ${endpoint.response.contentType}`}>
        {endpoint.response.shape ? (
          <Code text={formatShape(endpoint.response.shape)} />
        ) : (
          <Muted>{endpoint.response.contentType.includes("html") ? "HTML page; structure not analyzed." : "No JSON body captured."}</Muted>
        )}
      </Section>

      <Section title="Request code">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <Toggle label="Language" value={language} options={["fetch", "curl"]} onChange={setLanguage} />
          <Toggle label="Values" value={values} options={["example", "template"]} onChange={setValues} />
          <CopyButton text={() => snippet} />
        </div>
        <Code text={snippet} />
        <p className="mt-1.5 text-xs text-slate-500">
          {values === "example"
            ? "Captured values with credentials masked. This may include patient data: keep it on this screen."
            : "Every value replaced by a placeholder. Safe to share."}
        </p>
      </Section>
    </article>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h4>
      {hint && <p className="mb-1.5 text-xs text-slate-500">{hint}</p>}
      {children}
    </section>
  );
}

function Code({ text }: { text: string }) {
  return <pre className="max-h-80 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">{text}</pre>;
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-slate-500">{children}</p>;
}

function Toggle<T extends string>(props: { label: string; value: T; options: T[]; onChange: (value: T) => void }) {
  const { label, value, options, onChange } = props;
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={`rounded px-2.5 py-1 font-medium ${option === value ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"}`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
