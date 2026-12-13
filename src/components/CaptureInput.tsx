"use client";

import { useRef, useState } from "react";
import type { Sample } from "./Workbench";

const SAMPLES: Sample[] = [
  {
    label: "OpenMRS demo, patient search",
    file: "/samples/openmrs-patient-search.har",
    workflow: "Search for a patient by name",
    markers: "ZZTEST",
  },
  {
    label: "synthetic booking portal",
    file: "/samples/synthetic-booking.har",
    workflow: "Book an appointment for a patient",
    markers: "ZZTEST",
  },
  {
    label: "synthetic legacy form portal",
    file: "/samples/synthetic-legacy.har",
    workflow: "Save a new appointment",
    markers: "ZZTEST",
  },
];

interface Props {
  captureName?: string;
  busy: boolean;
  error: string | null;
  workflow: string;
  markers: string;
  onWorkflowChange: (value: string) => void;
  onMarkersChange: (value: string) => void;
  onFile: (file: File) => void;
  onPaste: (text: string) => void;
  onSample: (sample: Sample) => void;
  /** Undefined until a capture is loaded. */
  onAnalyze?: () => void;
}

const inputClass =
  "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200";

export function CaptureInput(props: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <form
        className="grid gap-5 md:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          props.onAnalyze?.();
        }}
      >
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-slate-900">1. Capture</span>
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files[0];
              if (file) props.onFile(file);
            }}
            className={`flex min-h-28 flex-1 flex-col items-center justify-center rounded-md border-2 border-dashed px-4 py-5 text-center text-sm transition-colors ${
              dragging ? "border-indigo-500 bg-indigo-50" : "border-slate-300 bg-slate-50 hover:border-slate-400"
            }`}
          >
            {props.busy ? (
              <span className="text-slate-600">Reading capture…</span>
            ) : props.captureName ? (
              <>
                <span className="font-medium text-slate-900">{props.captureName}</span>
                <span className="text-slate-500">Drop another .har file to replace it</span>
              </>
            ) : (
              <>
                <span className="font-medium text-slate-900">Drop a .har file here, or click to choose</span>
                <span className="text-slate-500">It is analyzed in this browser tab and never uploaded.</span>
              </>
            )}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".har,.json,application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) props.onFile(file);
              event.target.value = "";
            }}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <button type="button" className="text-indigo-700 hover:underline" onClick={() => setPasting(!pasting)}>
              {pasting ? "Hide paste box" : "Paste “Copy all as HAR” text instead"}
            </button>
            {SAMPLES.map((sample) => (
              <button key={sample.file} type="button" className="text-indigo-700 hover:underline" onClick={() => props.onSample(sample)}>
                Sample: {sample.label}
              </button>
            ))}
          </div>
          {pasting && (
            <div className="flex flex-col gap-2">
              <textarea
                aria-label="HAR text"
                className={`${inputClass} h-24 font-mono text-xs`}
                placeholder='{"log": {"entries": [ … ]}}'
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
              />
              <button
                type="button"
                disabled={!pasted.trim()}
                className="self-start rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                onClick={() => props.onPaste(pasted)}
              >
                Use pasted text
              </button>
            </div>
          )}
          {props.error && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
              {props.error}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-slate-900">2. What was done in the portal?</span>
            <input
              className={inputClass}
              placeholder="e.g. Book an appointment for a patient"
              maxLength={500}
              value={props.workflow}
              onChange={(event) => props.onWorkflowChange(event.target.value)}
            />
            <span className="text-xs text-slate-500">Sent to the AI together with endpoint structure. No captured values are sent.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-slate-900">3. Marker values typed during the workflow</span>
            <input
              className={inputClass}
              placeholder="e.g. ZZTEST, 555-0142"
              value={props.markers}
              onChange={(event) => props.onMarkersChange(event.target.value)}
            />
            <span className="text-xs text-slate-500">Comma-separated. Matched locally; the request that carried them ranks first.</span>
          </label>
          <button
            type="submit"
            disabled={!props.onAnalyze || props.busy}
            className="self-start rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            Analyze
          </button>
        </div>
      </form>

      <details className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-700">
        <summary className="cursor-pointer text-sm font-medium text-slate-700">How to capture on a locked-down machine</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>In Chrome or Edge, open the portal and press F12 (or Ctrl+Shift+I). Open the Network tab.</li>
          <li>Tick “Preserve log”, then click the clear button (🚫).</li>
          <li>Perform one workflow, using a made-up test value such as ZZTEST where you can type one.</li>
          <li>Click the download arrow, “Export HAR (sanitized)”. If downloads are blocked, right-click a request and choose “Copy all as HAR (sanitized)”.</li>
          <li>Send the file through your organisation’s approved channel.</li>
        </ol>
        <p className="mt-2 text-xs text-slate-500">
          Nothing is installed. If F12 does nothing, developer tools are disabled by policy and IT needs to allow them for the portal URL.
        </p>
      </details>
    </section>
  );
}
