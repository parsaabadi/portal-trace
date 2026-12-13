import { ApiCall, Selection } from "./filter";
import { MASK, isSecret, isSensitiveName } from "./mask";
import { detectFormat } from "./shape";
import { templatePath } from "./endpoints";

/**
 * A value in a request that the server issued earlier: an ID, a CSRF token.
 * An integration has to fetch it from `source` before it can make the call.
 */
export interface Prerequisite {
  /** Where the request uses the value, e.g. "query patientId" or "body visit.uuid". */
  usedIn: string;
  /** Shortened value for on-screen display only; credentials are masked. */
  preview: string;
  /** The earliest response that contained the value, when the capture has one. */
  source?: { method: string; path: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_AN_IDENTIFIER = new Set(["date-time", "date YYYY-MM-DD", "date MM/DD/YYYY", "time", "email", "url"]);
const NOISE_HEADERS = /^(:|sec-|accept|content-|user-agent|referer|origin|host|connection|cache-control|pragma|priority|cookie|if-)/i;
const MAX_VALUES = 40;

export function tracePrerequisites(
  call: ApiCall,
  textResponses: Selection["textResponses"],
  markers: string[],
): Prerequisite[] {
  const earlier = textResponses.filter((response) => response.index < call.index);
  const prerequisites: Prerequisite[] = [];
  const seen = new Set<string>();

  for (const { usedIn, name, value, secret } of requestValues(call)) {
    if (seen.size >= MAX_VALUES) break;
    if (seen.has(value) || !isTraceable(value, markers)) continue;
    seen.add(value);

    const source = earlier.find((response) => containsToken(response.text, value));
    // Report a missing source only where it matters: an ID or credential the
    // integration cannot invent. Other unmatched values are just user input.
    if (!source && !UUID.test(value) && !isSensitiveName(name)) continue;

    prerequisites.push({
      usedIn,
      preview: secret ? MASK : value.length > 16 ? `${value.slice(0, 16)}…` : value,
      source: source && { method: source.method, path: templatePath(source.url.pathname, markers) },
    });
  }
  return prerequisites;
}

/** Long enough, and identifier-like enough, that finding it in an earlier response is not a coincidence. */
function isTraceable(value: string, markers: string[]): boolean {
  if (/\s/.test(value)) return false;
  if (markers.some((marker) => value.toLowerCase().includes(marker.toLowerCase()))) return false;
  if (UUID.test(value)) return true;
  if (/^\d+$/.test(value)) return value.length >= 5;
  return value.length >= 8 && !NOT_AN_IDENTIFIER.has(detectFormat(value) ?? "");
}

/** True when `value` appears in `text` as a whole token, not inside a longer word or number. */
function containsToken(text: string, value: string): boolean {
  const isWordChar = (char: string | undefined) => char !== undefined && /[A-Za-z0-9]/.test(char);
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + value.length])) return true;
  }
  return false;
}

interface RequestValue {
  usedIn: string;
  name: string;
  value: string;
  /** Never shown, not even shortened. */
  secret: boolean;
}

function requestValues(call: ApiCall): RequestValue[] {
  const values: RequestValue[] = [];
  const add = (usedIn: string, name: string, raw: string) =>
    // Trace the token itself, without its "Bearer " prefix, so it matches the response that issued it.
    values.push({ usedIn, name, value: raw.replace(/^Bearer\s+/i, ""), secret: isSecret(name, raw) });

  for (const segment of call.url.pathname.split("/")) {
    if (segment && templatePath(segment) === "{id}") add("path", "", segment);
  }
  for (const [name, value] of call.url.searchParams) add(`query ${name}`, name, value);
  for (const header of call.entry.request.headers) {
    if (!NOISE_HEADERS.test(header.name)) add(`header ${header.name}`, header.name, header.value);
  }
  if (call.body.kind === "form") {
    for (const { name, value } of call.body.fields) add(`body ${name}`, name, value);
  }
  if (call.body.kind === "json") collectJsonLeaves(call.body.value, "", add);
  return values;
}

function collectJsonLeaves(value: unknown, path: string, add: (usedIn: string, name: string, raw: string) => void): void {
  if (typeof value === "string" || typeof value === "number") {
    add(`body ${path}`, path.split(".").pop() ?? "", String(value));
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectJsonLeaves(item, path, add));
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) collectJsonLeaves(child, path ? `${path}.${key}` : key, add);
  }
}
