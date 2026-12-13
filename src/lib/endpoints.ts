import { ApiCall, CallKind } from "./filter";
import { asRecord } from "./har";
import { hasFewDigits, mentionsMarker } from "./shape";

/** A field whose value names the operation when many operations share one URL. */
export interface Discriminator {
  name: string;
  value: string;
}

export interface EndpointGroup {
  method: string;
  host: string;
  /** Path with identifiers replaced, e.g. /patient/{id}/visits */
  path: string;
  discriminator?: Discriminator;
  kind: CallKind;
  calls: ApiCall[];
}

// Legacy portals, GraphQL and JSON-RPC send every operation to the same URL and
// say which one they mean in a field. Without this list, OpenEMR's appointment
// save and delete (both POST add_edit_event.php, form_action=save|delete) would
// be reported as one endpoint.
const DISCRIMINATOR_NAMES = new Set([
  "operationname",
  "action",
  "form_action",
  "method",
  "op",
  "cmd",
  "__eventtarget",
]);

// Operation names look like identifiers with at most two digits: "savePatient",
// "GetPatientV2", or two per part of a WebForms control ID such as
// "ctl00$ContentPlaceHolder1$btnSave". Anything else under these field names
// is treated as data, so an ID or a date in an "action" field never becomes a
// label that is sent to the LLM.
const OPERATION_NAME = /^[A-Za-z_$][\w.$:-]{0,79}$/;

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;

export function isIdSegment(segment: string): boolean {
  return ID_SEGMENT.test(segment);
}

// Path segments that are data rather than part of the route: an e-mail address,
// percent-encoded text ("Smith%20John"), or anything with three or more digits
// (dates, phone numbers, record numbers). "v1", "R4" and "oauth2" stay.
function isDataSegment(segment: string): boolean {
  return /[@%]/.test(segment) || (segment.match(/\d/g) ?? []).length > 2;
}

export function templatePath(pathname: string, markers: string[] = []): string {
  return pathname
    .split("/")
    .map((raw) => {
      // Path parameters (";jsessionid=…") are not part of the route.
      const segment = raw.split(";")[0];
      if (isIdSegment(segment)) return "{id}";
      // Some servers read "+" in a path as a space, so a typed "John Smith" can arrive as "John+Smith".
      const decoded = safeDecode(segment);
      if (isDataSegment(segment) || mentionsMarker(decoded, markers) || mentionsMarker(decoded.replaceAll("+", " "), markers)) return "{value}";
      return segment;
    })
    .join("/");
}

function findDiscriminator(call: ApiCall, markers: string[]): Discriminator | undefined {
  const fields: [string, unknown][] = [
    ...call.url.searchParams,
    ...(call.body.kind === "form" ? call.body.fields.map((f): [string, unknown] => [f.name, f.value]) : []),
    ...(call.body.kind === "json" ? Object.entries(asRecord(call.body.value) ?? {}) : []),
  ];
  for (const [name, value] of fields) {
    if (DISCRIMINATOR_NAMES.has(name.toLowerCase()) && typeof value === "string" && isOperationName(value, markers)) {
      return { name, value };
    }
  }
  return undefined;
}

function isOperationName(value: string, markers: string[]): boolean {
  return OPERATION_NAME.test(value) && hasFewDigits(value) && !mentionsMarker(value, markers);
}

export function groupCalls(calls: ApiCall[], markers: string[]): EndpointGroup[] {
  const groups = new Map<string, EndpointGroup>();
  for (const call of calls) {
    const path = templatePath(call.url.pathname, markers);
    const discriminator = findDiscriminator(call, markers);
    const key = [call.method, call.url.host, path, discriminator?.name, discriminator?.value, call.urlIsRedirectTarget].join(" ");

    const group = groups.get(key);
    if (group) group.calls.push(call);
    else groups.set(key, { method: call.method, host: call.url.host, path, discriminator, kind: call.kind, calls: [call] });
  }
  return [...groups.values()];
}

export function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
