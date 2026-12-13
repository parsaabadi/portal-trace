import { ApiCall, Selection } from "./filter";
import { Har } from "./har";

/** A problem with the capture itself, shown before the results so nobody trusts a bad capture. */
export interface HealthNote {
  level: "error" | "warning" | "info";
  message: string;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isWrite(method: string): boolean {
  return WRITE_METHODS.has(method);
}

export function checkHealth(input: {
  har: Har;
  selection: Selection;
  sanitized: boolean;
  markers: string[];
  ignoredMarkers: string[];
  markersFound: Set<string>;
}): HealthNote[] {
  const { har, selection, sanitized, markers, ignoredMarkers, markersFound } = input;
  const calls = selection.calls;
  const notes: HealthNote[] = [];

  if (har.log.entries.length === 0) {
    return [{ level: "error", message: "The capture is empty. Record the workflow with the Network panel open, then export." }];
  }
  if (calls.length === 0) {
    return [
      {
        level: "error",
        message:
          "No API calls found, only static files. Open the Network panel before performing the workflow and tick “Preserve log”.",
      },
    ];
  }

  const withoutBody = calls.filter((call) => expectsBody(call) && call.responseText === undefined).length;
  if (withoutBody > calls.length / 2) {
    notes.push({
      level: "warning",
      message:
        `${withoutBody} of ${calls.length} calls have no response body, so response shapes and token tracing are incomplete. ` +
        "Export from the Network panel with the tab still open, right after the workflow.",
    });
  }

  if (!calls.some((call) => isWrite(call.method))) {
    notes.push({
      level: "warning",
      message:
        "No write requests (POST, PUT, PATCH, DELETE) in this capture. If the workflow saves something, the capture missed it: " +
        "check that “Preserve log” was on and the export happened after saving.",
    });
  }

  for (const marker of markers.filter((m) => !markersFound.has(m))) {
    notes.push({
      level: "warning",
      message: `Marker “${marker}” does not appear in any request or response. Check the spelling against what was typed in the portal.`,
    });
  }
  for (const marker of ignoredMarkers) {
    notes.push({ level: "warning", message: `Marker “${marker}” is too short to be distinctive and was ignored. Use at least 3 characters.` });
  }

  const failed = calls.filter((call) => call.entry.response.status === 0 || call.entry.response.status >= 400).length;
  if (failed > 0) {
    notes.push({ level: "info", message: `${failed} call(s) failed or were cancelled in the capture. They are listed with their status.` });
  }
  if (sanitized) {
    notes.push({
      level: "info",
      message: "Sanitized export: Cookie and Authorization headers were removed by the browser, so auth details are inferred.",
    });
  }
  if (!har.log.entries.some((entry) => entry._resourceType)) {
    notes.push({
      level: "info",
      message: "This HAR was not exported from Chrome or Edge. Calls were classified by content type, which is less precise.",
    });
  }
  if (selection.hiddenThirdPartyHosts.length > 0) {
    notes.push({
      level: "info",
      message: `Hidden third-party hosts: ${selection.hiddenThirdPartyHosts.slice(0, 5).join(", ")}${selection.hiddenThirdPartyHosts.length > 5 ? ", …" : ""}.`,
    });
  }
  return notes;
}

function expectsBody(call: ApiCall): boolean {
  const status = call.entry.response.status;
  return status >= 200 && status < 300 && status !== 204;
}
