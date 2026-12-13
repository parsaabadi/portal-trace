import { ApiCall, CallKind } from "./filter";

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

// Operation names look like identifiers: letters, no digits. Anything else
// under these field names is treated as data and ignored, so an ID or a date
// in an "action" field never becomes a label that is sent to the LLM.
const OPERATION_NAME = /^[A-Za-z_$][A-Za-z_.$:-]{0,79}$/;

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;

// Path segments that are data rather than part of the route: an e-mail address,
// percent-encoded text ("Smith%20John"), or anything with three or more digits
// (dates, phone numbers, record numbers). "v1", "R4" and "oauth2" stay.
function isDataSegment(segment: string): boolean {
  return /[@%]/.test(segment) || (segment.match(/\d/g) ?? []).length >= 3;
}

export function templatePath(pathname: string, markers: string[] = []): string {
  return pathname
    .split("/")
    .map((segment) => {
      if (ID_SEGMENT.test(segment)) return "{id}";
      if (isDataSegment(segment)) return "{value}";
      const decoded = safeDecode(segment).toLowerCase();
      return markers.some((m) => decoded.includes(m.toLowerCase())) ? "{value}" : segment;
    })
    .join("/");
}

export function findDiscriminator(call: ApiCall): Discriminator | undefined {
  const fields: [string, unknown][] = [...call.url.searchParams];
  if (call.body.kind === "form") fields.push(...call.body.fields.map((f): [string, unknown] => [f.name, f.value]));
  if (call.body.kind === "json" && isRecord(call.body.value)) fields.push(...Object.entries(call.body.value));

  for (const [name, value] of fields) {
    if (DISCRIMINATOR_NAMES.has(name.toLowerCase()) && typeof value === "string" && OPERATION_NAME.test(value)) {
      return { name, value };
    }
  }
  return undefined;
}

export function groupCalls(calls: ApiCall[], markers: string[] = []): EndpointGroup[] {
  const groups = new Map<string, EndpointGroup>();
  for (const call of calls) {
    const path = templatePath(call.url.pathname, markers);
    const discriminator = findDiscriminator(call);
    const key = [call.method, call.url.host, path, discriminator?.name, discriminator?.value].join(" ");

    const group = groups.get(key);
    if (group) group.calls.push(call);
    else groups.set(key, { method: call.method, host: call.url.host, path, discriminator, kind: call.kind, calls: [call] });
  }
  return [...groups.values()];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
