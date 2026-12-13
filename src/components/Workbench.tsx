"use client";

import { useRef, useState } from "react";
import { Analysis, analyze } from "@/lib/analyze";
import { Explanation, toCatalog } from "@/lib/catalog";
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
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [selectedId, setSelectedId] = useState("e1");
  const [ai, setAi] = useState<AiState>({ status: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingExplain = useRef<AbortController | null>(null);

  function run(har: Har, workflowText: string, markerText: string) {
    const result = analyze(har, markerText.split(","));
    setAnalysis(result);
    setSelectedId("e1");
    void requestExplanation(result, workflowText.trim());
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
      setAi(response.ok ? { status: "done", explanation: body } : { status: "unavailable", message: body.error });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setAi({ status: "unavailable", message: "Could not reach the AI service. Results use the built-in ranking." });
      console.error(cause);
    }
  }

  async function loadText(readText: () => Promise<string>, name: string, sample?: Sample) {
    setBusy(true);
    setError(null);
    try {
      const har = parseHar(await readText());
      setCapture({ har, name });
      if (sample) {
        setWorkflow(sample.workflow);
        setMarkers(sample.markers);
      }
      run(har, sample?.workflow ?? workflow, sample?.markers ?? markers);
    } catch (cause) {
      setError(cause instanceof HarParseError ? cause.message : "Could not read this file.");
    } finally {
      setBusy(false);
    }
  }

  const explanation = ai.status === "done" ? ai.explanation : undefined;
  const selected = analysis?.endpoints.find((e) => e.id === selectedId) ?? analysis?.endpoints[0];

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
          loadText(async () => (await fetch(sample.file)).text(), sample.label, sample)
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
                    <CopyButton label="Copy report" text={() => toMarkdown(analysis, workflow, explanation)} />
                    <button
                      type="button"
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      onClick={() => download("api-trace.md", toMarkdown(analysis, workflow, explanation))}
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

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  link.click();
  URL.revokeObjectURL(url);
}
