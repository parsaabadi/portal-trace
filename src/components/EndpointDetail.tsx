import type { Endpoint } from "@/lib/analyze";
import { formatShape } from "@/lib/shape";
import { toCurl, toFetch } from "@/lib/snippet";
import { cardClass, CopyButton, EndpointTitle, focusRing } from "./ui";

/** How request code is shown. Held by the parent so the choice survives switching endpoints. */
export interface CodeView {
  language: "fetch" | "curl";
  values: "example" | "template";
}

interface Props {
  endpoint: Endpoint;
  described?: { name: string; purpose: string };
  codeView: CodeView;
  onCodeViewChange: (view: CodeView) => void;
  ref?: React.Ref<HTMLElement>;
}

export function EndpointDetail({ endpoint, described, codeView, onCodeViewChange, ref }: Props) {
  // Captured values, here and in the request code, are shown only when the example is asked for:
  // masking works by name and pattern, so an ID or a record number under an ordinary name is not caught.
  const showValues = codeView.values === "example";
  const request = showValues ? endpoint.example : endpoint.template;
  const snippet = codeView.language === "fetch" ? toFetch(request) : toCurl(request);
  const facts = [
    endpoint.host,
    endpoint.callCount === 1 ? "1 call" : `${endpoint.callCount} calls`,
    `status ${endpoint.statuses.join(", ")}`,
    endpoint.markersInRequest.length > 0 && `request contains ${endpoint.markersInRequest.join(", ")}`,
    endpoint.markersInResponse.length > 0 && `response contains ${endpoint.markersInResponse.join(", ")}`,
  ].filter(Boolean);

  return (
    <article ref={ref} tabIndex={-1} className={`${cardClass} min-w-0 scroll-mt-4 divide-y divide-slate-200 outline-none`}>
      <header className="flex flex-col gap-2 p-5">
        <h3>
          <EndpointTitle endpoint={endpoint} className="text-sm font-semibold text-slate-900" />
        </h3>
        {described && (
          <p className="max-w-prose text-sm leading-6 text-slate-700">
            <span className="font-medium text-slate-900">{described.name}.</span> {described.purpose}
          </p>
        )}
        <p className="text-xs leading-5 text-slate-600">{facts.join(" · ")}</p>
        {endpoint.redirected && (
          <p className="max-w-prose text-[13px] leading-5 text-slate-900">
            Recorded under the address it redirected to, as Safari does. The address it was sent to is not in the capture.
            {endpoint.redirected.postedFrom && (
              <>
                {" "}
                It is probably the action of a form on <span className="font-mono">{endpoint.redirected.postedFrom}</span>.
              </>
            )}
          </p>
        )}
      </header>

      {endpoint.auth.length > 0 && (
        <Section title="Authentication">
          <ul className="flex max-w-prose flex-col gap-1 text-[13px] leading-5 text-slate-700">
            {endpoint.auth.map((signal, index) => (
              <li key={index}>{signal.detail}</li>
            ))}
          </ul>
        </Section>
      )}

      {endpoint.prerequisites.length > 0 && (
        <Section
          title="Values seen in earlier responses"
          hint={
            showValues
              ? "Matched by value, so this call probably depends on those responses."
              : "Matched by value, so this call probably depends on those responses. Switch the request code to “example” to see the values."
          }
        >
          <ul className="divide-y divide-slate-100 text-xs leading-5">
            {endpoint.prerequisites.map((p, index) => (
              <li
                key={index}
                className={`grid gap-x-4 py-1.5 wrap-anywhere ${
                  showValues ? "sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,3fr)]" : "sm:grid-cols-[minmax(0,2fr)_minmax(0,4.5fr)]"
                }`}
              >
                <span className="font-mono text-slate-900">{p.usedIn}</span>
                {showValues && <span className="font-mono text-slate-600">{p.preview}</span>}
                <span className="text-slate-700">
                  {p.firstSeenIn ? (
                    <>
                      first seen in{" "}
                      <span className="font-mono">
                        {p.firstSeenIn.method} {p.firstSeenIn.path}
                      </span>
                    </>
                  ) : (
                    "not in any earlier response in this capture"
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {endpoint.query && (
        <Section title="Query parameters">
          <Code text={formatShape(endpoint.query)} />
        </Section>
      )}
      {endpoint.requestBody && (
        <Section title="Request body" contentType={endpoint.requestBody.contentType}>
          {endpoint.requestBody.shape ? (
            <Code text={formatShape(endpoint.requestBody.shape)} />
          ) : (
            <Muted>Not JSON or form data, so its structure is not analyzed.</Muted>
          )}
        </Section>
      )}
      <Section title="Response" contentType={endpoint.response.contentType}>
        {endpoint.response.shape ? (
          <Code text={formatShape(endpoint.response.shape)} />
        ) : (
          <Muted>
            {endpoint.response.contentType.includes("html") ? "An HTML page. Its structure is not analyzed." : "No JSON body was captured."}
          </Muted>
        )}
      </Section>

      <Section title="Request code">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Toggle
            label="Language"
            value={codeView.language}
            options={["fetch", "curl"]}
            onChange={(language) => onCodeViewChange({ ...codeView, language })}
          />
          <Toggle
            label="Values"
            value={codeView.values}
            options={["template", "example"]}
            onChange={(values) => onCodeViewChange({ ...codeView, values })}
          />
          <span className="ml-auto">
            <CopyButton text={() => snippet} />
          </span>
        </div>
        <Code text={snippet} />
        <p className="mt-2 max-w-prose text-xs leading-5 text-slate-600">
          {showValues
            ? "Values as captured. Credentials are masked by name and pattern, which can miss some, and the rest may include patient data. Do not paste this into tickets or chat."
            : "Values are replaced by placeholders. The host, path, operation name, media types, and header and field names are kept as captured, so read them before sharing."}
        </p>
      </Section>
    </article>
  );
}

function Section(props: { title: string; contentType?: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="p-5">
      <h4 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold text-slate-900">
        {props.title}{" "}
        {props.contentType && props.contentType !== "unknown" && <span className="font-mono text-xs font-normal text-slate-600">{props.contentType}</span>}
      </h4>
      {props.hint && <p className="mb-2 text-xs leading-5 text-slate-600">{props.hint}</p>}
      {props.children}
    </section>
  );
}

function Code({ text }: { text: string }) {
  // The browser makes a scrolling block focusable for keyboard users, so it needs the focus ring.
  return (
    <pre className={`${focusRing} max-h-80 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 text-slate-800`}>
      {text}
    </pre>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] leading-5 text-slate-600">{children}</p>;
}

function Toggle<T extends string>(props: { label: string; value: T; options: T[]; onChange: (value: T) => void }) {
  const { label, value, options, onChange } = props;
  return (
    <div role="group" aria-label={label} className="inline-flex h-8 items-center gap-0.5 rounded-md border border-slate-300 bg-white p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={`h-full rounded px-2.5 text-[13px] font-medium transition-colors ${focusRing} ${
            option === value ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
