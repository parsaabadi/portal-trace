import { ApiCall, CallSelection } from "./filter";
import { Har } from "./har";

/** Something about the capture itself that limits what the results can be trusted for. */
export interface HealthNote {
  level: "error" | "warning" | "info";
  message: string;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_HOSTS_LISTED = 5;

export function isWrite(method: string): boolean {
  return WRITE_METHODS.has(method);
}

export function checkHealth(input: {
  har: Har;
  selection: CallSelection;
  sanitized: boolean;
  markers: string[];
  ignoredMarkers: string[];
  markersFound: Set<string>;
}): HealthNote[] {
  const { har, selection, sanitized, markers, ignoredMarkers, markersFound } = input;
  const calls = selection.calls;

  if (har.log.entries.length === 0) {
    return [{ level: "error", message: "The capture is empty. Record the workflow with the Network panel open, then export." }];
  }
  if (calls.length === 0) {
    return [
      {
        level: "error",
        message:
          "No API calls in this capture, only static files and plain page loads. " +
          "Open the Network panel before performing the workflow and tick “Preserve log”.",
      },
    ];
  }

  const notes: HealthNote[] = [];
  const withoutBody = calls.filter((call) => expectsBody(call) && call.responseText === undefined).length;
  if (withoutBody > calls.length / 2) {
    notes.push({
      level: "warning",
      message:
        `${withoutBody} of ${calls.length} calls have no response body, so response shapes and value tracing are incomplete. ` +
        "Export right after the workflow, with the tab still open.",
    });
  }
  const redirected = calls.filter((call) => call.urlIsRedirectTarget).length;
  if (redirected > 0) {
    notes.push({
      level: "warning",
      message:
        redirected === 1
          ? "1 request was recorded under the address it redirected to, as Safari does, so the address it was sent to is not in the capture. Chrome and Edge record it."
          : `${redirected} requests were recorded under the address they redirected to, as Safari does, so the address they were sent to is not in the capture. Chrome and Edge record it.`,
    });
  }
  for (const marker of markers.filter((m) => !markersFound.has(m))) {
    notes.push({
      level: "warning",
      message: `Marker “${marker}” is not in any request or response of the portal. Check the spelling against what was typed.`,
    });
  }
  for (const marker of ignoredMarkers) {
    notes.push({ level: "warning", message: `Marker “${marker}” is too short to be distinctive and was ignored. Use at least 3 characters.` });
  }

  // Not a warning: it is expected for every workflow that only reads.
  if (!calls.some((call) => isWrite(call.method))) {
    notes.push({
      level: "info",
      message:
        "No write requests (POST, PUT, PATCH, DELETE) in this capture. If the workflow saves something, it was missed: " +
        "check that “Preserve log” was on, and export after saving.",
    });
  }
  const failed = calls.filter((call) => call.entry.response.status === 0 || call.entry.response.status >= 400).length;
  if (failed > 0) {
    notes.push({ level: "info", message: `${failed} ${failed === 1 ? "call" : "calls"} did not succeed (cancelled, or status 400 and above).` });
  }
  if (sanitized) {
    notes.push({
      level: "info",
      message: "No Cookie or Authorization headers, so this is probably a sanitized export. Authentication details are inferred.",
    });
  }
  if (!har.log.entries.some((entry) => entry._resourceType)) {
    notes.push({
      level: "info",
      message: "This HAR has no Chrome resource types, so calls were classified by content type, which is less precise.",
    });
  }
  if (selection.hiddenHosts.length > 0) {
    const listed = selection.hiddenHosts.slice(0, MAX_HOSTS_LISTED).map(({ host, calls }) => `${host} (${calls})`);
    const more = selection.hiddenHosts.length > MAX_HOSTS_LISTED ? ", …" : "";
    notes.push({ level: "info", message: `Calls to other hosts are hidden: ${listed.join(", ")}${more}.` });
  }
  return notes;
}

function expectsBody(call: ApiCall): boolean {
  const status = call.entry.response.status;
  return status >= 200 && status < 300 && status !== 204;
}
