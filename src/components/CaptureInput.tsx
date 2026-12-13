"use client";

import { useRef, useState } from "react";
import { MAX_CATALOG_ENDPOINTS, MAX_WORKFLOW_CHARS } from "@/lib/catalog";
import type { HealthNote } from "@/lib/health";
import { HealthNotes } from "./HealthNotes";
import { Button, cardClass, focusRing, inputClass } from "./ui";

export interface Sample {
  label: string;
  file: string;
  workflow: string;
  markers: string;
}

const SAMPLES: Sample[] = [
  {
    label: "OpenMRS search (public demo)",
    file: "/samples/openmrs-patient-search.har",
    workflow: "Search for a patient by name",
    markers: "ZZTEST",
  },
  {
    label: "Booking (synthetic)",
    file: "/samples/synthetic-booking.har",
    workflow: "Book an appointment for a patient",
    markers: "ZZTEST",
  },
  {
    label: "Legacy forms (synthetic)",
    file: "/samples/synthetic-legacy.har",
    workflow: "Save a new appointment",
    markers: "ZZTEST",
  },
  {
    label: "Demo portal (Chrome export)",
    file: "/samples/demo-portal-chrome.har",
    workflow: "Delete an appointment",
    markers: "ZZTEST",
  },
  {
    label: "Demo portal (Safari export)",
    file: "/samples/demo-portal-safari.har",
    workflow: "Delete an appointment",
    markers: "ZZTEST",
  },
];

// What leaves the browser. Keep both in step with toCatalog in lib/catalog.ts, which builds the summary.
const SENT_IN_FULL =
  `If a workflow is entered, loading a capture sends the workflow text and a summary of up to ${MAX_CATALOG_ENDPOINTS} endpoints ` +
  "through this app’s server to OpenAI. The summary holds each endpoint’s method, path, operation name, kind (API call, form post " +
  "or page), field names and types, response content type, status codes, call count and whether a marker appeared. Field values, " +
  "headers and the markers themselves stay in this browser. Paths and field names are sent as captured, except parts that look " +
  "like IDs or data.";
const SENT_IN_BRIEF =
  "If a workflow is entered, Analyze sends the workflow text and a structural summary of the endpoints to OpenAI. Field values and headers are not sent.";

const linkClass = `rounded text-left text-[13px] text-accent underline-offset-2 hover:underline ${focusRing}`;
const errorClass = "rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800";

interface FieldsProps {
  workflow: string;
  markers: string;
  onWorkflowChange: (value: string) => void;
  onMarkersChange: (value: string) => void;
}

interface StartProps extends FieldsProps {
  busy: boolean;
  error: string | null;
  focusChooser: boolean;
  onFile: (file: File) => void;
  onPaste: (text: string) => void;
  onSample: (sample: Sample) => void;
}

/** The starting point: no capture loaded yet. Analysis runs as soon as one is. */
export function CaptureStart(props: StartProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  // An error is shown beside the control that caused it.
  const [source, setSource] = useState<"file" | "paste">("file");
  const error = props.error && (
    <p role="alert" className={errorClass}>
      {props.error}
    </p>
  );

  function choose(file: File | undefined) {
    if (!file) return;
    setSource("file");
    props.onFile(file);
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Find the API call behind a portal workflow</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Load a network capture (HAR) recorded on the customer’s machine. Portal Trace lists the portal’s internal endpoints, picks
          the call most likely behind the workflow, and writes the request code.
        </p>
      </div>

      <section className={`${cardClass} flex flex-col gap-5 p-5`}>
        <div className="flex flex-col gap-3">
          <button
            type="button"
            autoFocus={props.focusChooser}
            onClick={() => fileInput.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              choose(event.dataTransfer.files[0]);
            }}
            className={`flex min-h-32 flex-col items-center justify-center gap-1 rounded-md border border-dashed px-4 py-6 text-center transition-colors ${focusRing} ${
              dragging ? "border-accent bg-accent-soft" : "border-slate-300 bg-slate-50 hover:border-slate-400 hover:bg-slate-100"
            }`}
          >
            <span className="text-sm font-medium text-slate-900">
              {props.busy ? "Reading capture…" : "Drop a .har file here, or click to choose one"}
            </span>
            <span className="text-[13px] text-slate-600">The file is read in this browser tab. It is not uploaded or stored.</span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".har,.json,application/json"
            className="hidden"
            onChange={(event) => {
              choose(event.target.files?.[0]);
              event.target.value = "";
            }}
          />

          {source === "file" && error}

          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[13px] text-slate-600">Or try a sample:</span>
            {SAMPLES.map((sample) => (
              <Button
                key={sample.file}
                onClick={() => {
                  setSource("file");
                  props.onSample(sample);
                }}
              >
                {sample.label}
              </Button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <button type="button" aria-expanded={pasting} onClick={() => setPasting(!pasting)} className={`self-start ${linkClass}`}>
              {pasting ? "Hide the paste box" : "Downloads blocked? Paste “Copy all as HAR” text instead"}
            </button>
            {pasting && (
              <>
                <textarea
                  aria-label="HAR text"
                  className={`${inputClass} h-28 py-2 font-mono text-xs`}
                  placeholder='{"log": {"entries": [ … ]}}'
                  value={pasted}
                  onChange={(event) => setPasted(event.target.value)}
                />
                {source === "paste" && error}
                <Button
                  className="self-start"
                  disabled={!pasted.trim()}
                  onClick={() => {
                    setSource("paste");
                    props.onPaste(pasted);
                  }}
                >
                  Analyze pasted text
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-200 pt-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <WorkflowFields {...props} />
          </div>
          <p className="text-xs leading-5 text-slate-600">Both are optional and can be added after loading. {SENT_IN_FULL}</p>
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-slate-900">Recording a capture</h2>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] leading-5 text-slate-700">
          <li>In Chrome or Edge, open the portal and press F12 (or Ctrl+Shift+I), then open the Network tab.</li>
          <li>Tick “Keep log” (“Preserve log” in some versions) and click the Clear button so the list is empty.</li>
          <li>Perform one workflow. Where you can type a value, use a made-up one such as ZZTEST.</li>
          <li>Before leaving the last screen, click the download arrow (Export HAR). If a menu opens, choose the sanitized option.</li>
          <li>Send the file through your organization’s approved channel, with the test values you typed.</li>
        </ol>
        <p className="mt-2 text-xs leading-5 text-slate-600">
          The version of these steps to send to a customer is <span className="font-mono">docs/capture-guide.md</span>.
        </p>
      </section>
    </div>
  );
}

interface BarProps extends FieldsProps {
  captureName: string;
  notes: HealthNote[];
  error: string | null;
  matching: boolean;
  onAnalyze: () => void;
  onReset: () => void;
}

/** The same inputs once a capture is loaded, compressed to one row so results come first. */
export function CaptureBar(props: BarProps) {
  return (
    <section className={`${cardClass} p-5`}>
      <form
        className="grid items-end gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,2fr)_minmax(0,1.2fr)_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          props.onAnalyze();
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-medium text-slate-600">Capture</span>
          <div className="flex h-8 items-center gap-3">
            <span className="min-w-0 truncate text-sm font-medium text-slate-900" title={props.captureName}>
              {props.captureName}
            </span>
            <button type="button" onClick={props.onReset} className={`shrink-0 ${linkClass}`}>
              New capture
            </button>
          </div>
        </div>
        <WorkflowFields {...props} />
        {/* Disabled while a match is pending, so a second press does not start a second request. */}
        <Button type="submit" variant="primary" disabled={props.matching}>
          Analyze
        </Button>
      </form>
      {props.error && (
        <p role="alert" className={`mt-3 ${errorClass}`}>
          {props.error}
        </p>
      )}
      <p className="mt-3 text-xs leading-5 text-slate-600">{SENT_IN_BRIEF}</p>
      {props.notes.length > 0 && (
        <div className="mt-4 border-t border-slate-200 pt-4">
          <HealthNotes notes={props.notes} />
        </div>
      )}
    </section>
  );
}

function WorkflowFields(props: FieldsProps) {
  return (
    <>
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className="text-xs font-medium text-slate-600">Workflow performed in the portal</span>
        <input
          className={inputClass}
          placeholder="Book an appointment for a patient"
          maxLength={MAX_WORKFLOW_CHARS}
          value={props.workflow}
          onChange={(event) => props.onWorkflowChange(event.target.value)}
        />
      </label>
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className="text-xs font-medium text-slate-600">Test values typed during it (markers)</span>
        <input
          className={inputClass}
          placeholder="ZZTEST, 555-0142"
          value={props.markers}
          onChange={(event) => props.onMarkersChange(event.target.value)}
        />
      </label>
    </>
  );
}
