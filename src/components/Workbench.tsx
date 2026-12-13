"use client";

import { useEffect, useRef, useState } from "react";
import { Analysis, analyze } from "@/lib/analyze";
import { explanationSchema, toCatalog } from "@/lib/catalog";
import { Har, HarParseError, parseHar } from "@/lib/har";
import { toMarkdown } from "@/lib/markdown";
import { CaptureBar, CaptureStart, Sample } from "./CaptureInput";
import { CodeView, EndpointDetail } from "./EndpointDetail";
import { EndpointList } from "./EndpointList";
import { AiState, Recommendation } from "./Recommendation";
import { Button, CopyButton } from "./ui";

interface Capture {
  har: Har;
  name: string;
}

/** A capture with its analysis and the workflow text that analysis was run for, so the report matches its explanation. */
interface Loaded extends Capture {
  analysis: Analysis;
  workflow: string;
}

export function Workbench() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [workflow, setWorkflow] = useState("");
  const [markers, setMarkers] = useState("");
  const [selectedId, setSelectedId] = useState("e1");
  const [codeView, setCodeView] = useState<CodeView>({ language: "fetch", values: "example" });
  const [ai, setAi] = useState<AiState>({ status: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingExplain = useRef<AbortController | null>(null);
  const latestLoad = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const detail = useRef<HTMLElement>(null);

  // Loading a capture replaces the screen, which would leave keyboard focus nowhere.
  const har = loaded?.har;
  useEffect(() => {
    if (har) heading.current?.focus();
  }, [har]);

  function run(capture: Capture, workflowText: string, markerText: string) {
    setError(null);
    let analysis: Analysis;
    try {
      analysis = analyze(capture.har, markerText.split(","));
    } catch (cause) {
      // parseHar already normalized the input, so this is a bug in the analysis, not a bad file.
      console.error(cause);
      setError("This capture could not be analyzed. The error is in the browser console.");
      return;
    }
    if (analysis.endpoints.length === 0) {
      // Nothing to list. Say why on the screen where another capture can be loaded.
      setError(analysis.health.find((note) => note.level === "error")?.message ?? "No API calls found in this capture.");
      return;
    }
    setLoaded({ ...capture, analysis, workflow: workflowText.trim() });
    setSelectedId("e1");
    void requestExplanation(analysis, workflowText.trim());
  }

  async function requestExplanation(analysis: Analysis, workflowText: string) {
    pendingExplain.current?.abort();
    if (!workflowText) {
      setAi({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    pendingExplain.current = controller;
    setAi({ status: "loading" });
    try {
      // The only request that carries anything derived from the capture:
      // the workflow text and the catalog, a value-free summary of each endpoint.
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow: workflowText.slice(0, 500), catalog: toCatalog(analysis) }),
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
      if (sample) {
        setWorkflow(sample.workflow);
        setMarkers(sample.markers);
      }
      run({ har, name }, sample?.workflow ?? workflow, sample?.markers ?? markers);
    } catch (cause) {
      setError(cause instanceof HarParseError ? cause.message : "Could not read this file.");
    } finally {
      if (load === latestLoad.current) setBusy(false);
    }
  }

  function reset() {
    pendingExplain.current?.abort();
    setLoaded(null);
    setAi({ status: "idle" });
    setError(null);
  }

  function select(id: string) {
    setSelectedId(id);
    // Below the two-column layout the detail panel is under the list, out of view.
    if (!window.matchMedia("(min-width: 1024px)").matches) detail.current?.scrollIntoView();
  }

  const fields = { workflow, markers, onWorkflowChange: setWorkflow, onMarkersChange: setMarkers };

  if (!loaded) {
    return (
      <CaptureStart
        {...fields}
        busy={busy}
        error={error}
        onFile={(file) => loadText(() => file.text(), file.name)}
        onPaste={(text) => loadText(async () => text, "Pasted HAR")}
        onSample={(sample) => loadText(() => fetchText(sample.file), sample.label, sample)}
      />
    );
  }

  const { analysis } = loaded;
  const explanation = ai.status === "done" ? ai.explanation : undefined;
  const selected = analysis.endpoints.find((e) => e.id === selectedId) ?? analysis.endpoints[0];
  const report = () => toMarkdown(analysis, loaded.workflow, explanation);

  return (
    <>
      <CaptureBar
        {...fields}
        captureName={loaded.name}
        notes={analysis.health}
        error={error}
        onAnalyze={() => run(loaded, workflow, markers)}
        onReset={reset}
      />

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 ref={heading} tabIndex={-1} className="text-base font-semibold text-slate-900 outline-none">
            {analysis.endpoints.length === 1 ? "1 endpoint" : `${analysis.endpoints.length} endpoints`}
            <span className="ml-2.5 text-[13px] font-normal text-slate-600">
              {analysis.siteHost} · {analysis.totalEntries} requests captured
            </span>
          </h2>
          <div className="flex gap-2">
            <CopyButton label="Copy report" text={report} />
            <Button onClick={() => download("api-trace.md", report())}>Export Markdown</Button>
          </div>
        </div>
        {/* The recommendation sits beside the list, so the list does not move when the AI answer
            arrives. In one column the answer comes first, then the list, then the detail. */}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <EndpointList endpoints={analysis.endpoints} explanation={explanation} selectedId={selected.id} onSelect={select} />
          <div className="flex min-w-0 flex-col gap-4 max-lg:contents">
            <div className="min-w-0 max-lg:order-first">
              <Recommendation ai={ai} analysis={analysis} onSelect={select} />
            </div>
            <EndpointDetail
              ref={detail}
              endpoint={selected}
              described={explanation?.endpoints.find((e) => e.endpointId === selected.id)}
              codeView={codeView}
              onCodeViewChange={setCodeView}
            />
          </div>
        </div>
      </section>
    </>
  );
}

const AI_FAILED = "The AI request failed.";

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
