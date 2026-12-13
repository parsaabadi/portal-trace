"use client";

import { useRef, useState } from "react";
import { Analysis, analyze } from "@/lib/analyze";
import { Explanation, explanationSchema, toCatalog } from "@/lib/catalog";
import { Har, HarParseError, parseHar } from "@/lib/har";
import { toMarkdown } from "@/lib/markdown";
import { CaptureInput } from "./CaptureInput";
import { CopyButton } from "./CopyButton";
import { EndpointDetail } from "./EndpointDetail";
import { EndpointList } from "./EndpointList";
import { HealthNotes } from "./HealthNotes";
import { Recommendation } from "./Recommendation";

export type AiState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; explanation: Explanation }
  | { status: "unavailable"; message: string };

export interface Sample {
  label: string;
  file: string;
  workflow: string;
  markers: string;
}

export function Workbench() {
  const [capture, setCapture] = useState<{ har: Har; name: string } | null>(null);
  const [workflow, setWorkflow] = useState("");
  const [markers, setMarkers] = useState("");
  // The analysis together with the workflow text it was run for, so the report matches its explanation.
  const [result, setResult] = useState<{ analysis: Analysis; workflow: string } | null>(null);
  const [selectedId, setSelectedId] = useState("e1");
  const [ai, setAi] = useState<AiState>({ status: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingExplain = useRef<AbortController | null>(null);
  const latestLoad = useRef(0);

  function run(har: Har, workflowText: string, markerText: string) {
    setError(null);
    try {
      const analysis = analyze(har, markerText.split(","));
      setResult({ analysis, workflow: workflowText.trim() });
      setSelectedId("e1");
      void requestExplanation(analysis, workflowText.trim());
    } catch (cause) {
      // parseHar normalises the input, so this is a bug in the analysis, not a bad file.
      console.error(cause);
      setResult(null);
      setError("This capture could not be analyzed. The error is in the browser console.");
    }
  }

  async function requestExplanation(result: Analysis, workflowText: string) {
    pendingExplain.current?.abort();
    if (!workflowText || result.endpoints.length === 0) {
      setAi({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    pendingExplain.current = controller;
    setAi({ status: "loading" });
    try {
      // Only the workflow text and the value-free catalog leave the browser.
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow: workflowText.slice(0, 500), catalog: toCatalog(result) }),
        signal: controller.signal,
      });
      const body = await response.json();
      const explanation = explanationSchema.safeParse(body);
      if (response.ok && explanation.success) setAi({ status: "done", explanation: explanation.data });
      else setAi({ status: "unavailable", message: typeof body?.error === "string" ? body.error : AI_FAILED });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setAi({ status: "unavailable", message: AI_FAILED });
      console.error(cause);
    }
  }

  async function loadText(readText: () => Promise<string>, name: string, sample?: Sample) {
    const load = ++latestLoad.current;
    setBusy(true);
    setError(null);
    try {
      const text = await readText();
      await nextPaint(); // let "Reading capture…" show before parsing blocks the thread
      if (load !== latestLoad.current) return; // a newer file was chosen meanwhile
      const har = parseHar(text);
      setCapture({ har, name });
      if (sample) {
        setWorkflow(sample.workflow);
        setMarkers(sample.markers);
      }
      run(har, sample?.workflow ?? workflow, sample?.markers ?? markers);
    } catch (cause) {
      setError(cause instanceof HarParseError ? cause.message : "Could not read this file.");
    } finally {
      if (load === latestLoad.current) setBusy(false);
    }
  }

  const explanation = ai.status === "done" ? ai.explanation : undefined;
  const analysis = result?.analysis;
  const selected = analysis?.endpoints.find((e) => e.id === selectedId) ?? analysis?.endpoints[0];
  const report = () => (result ? toMarkdown(result.analysis, result.workflow, explanation) : "");

  return (
    <div className="flex flex-col gap-6">
      <CaptureInput
        captureName={capture?.name}
        busy={busy}
        error={error}
        workflow={workflow}
        markers={markers}
        onWorkflowChange={setWorkflow}
        onMarkersChange={setMarkers}
        onFile={(file) => loadText(() => file.text(), file.name)}
        onPaste={(text) => loadText(async () => text, "pasted HAR")}
        onSample={(sample) =>
          loadText(() => fetchText(sample.file), sample.label, sample)
        }
        onAnalyze={capture ? () => run(capture.har, workflow, markers) : undefined}
      />

      {analysis && (
        <>
          <HealthNotes notes={analysis.health} />

          {analysis.endpoints.length > 0 && selected && (
            <>
              <Recommendation ai={ai} analysis={analysis} onSelect={setSelectedId} />

              <section>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {analysis.endpoints.length} endpoints on {analysis.siteHost}
                    <span className="ml-2 font-normal text-slate-500">
                      from {analysis.totalEntries} captured requests
                    </span>
                  </h2>
                  <div className="flex gap-2">
                    <CopyButton label="Copy report" text={report} />
                    <button
                      type="button"
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      onClick={() => download("api-trace.md", report())}
                    >
                      Download report (.md)
                    </button>
                  </div>
                </div>
                <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                  <EndpointList
                    endpoints={analysis.endpoints}
                    explanation={explanation}
                    selectedId={selected.id}
                    onSelect={setSelectedId}
                  />
                  <EndpointDetail
                    key={selected.id}
                    endpoint={selected}
                    described={explanation?.endpoints.find((e) => e.endpointId === selected.id)}
                  />
                </div>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

const AI_FAILED = "The AI request failed. Results use the built-in ranking.";

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}`);
  return response.text();
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
