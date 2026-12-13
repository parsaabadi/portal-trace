// The subset of the HAR 1.2 format this tool reads. Fields prefixed with "_"
// are Chrome DevTools extensions and are absent in other browsers' exports.

export interface NameValue {
  name: string;
  value: string;
}

export interface HarEntry {
  startedDateTime?: string;
  _resourceType?: string;
  request: {
    method: string;
    url: string;
    headers: NameValue[];
    postData?: { mimeType?: string; text?: string; params?: NameValue[] };
  };
  response: {
    status: number;
    headers: NameValue[];
    content?: { mimeType?: string; size?: number; text?: string; encoding?: string };
  };
}

export interface Har {
  log: { entries: HarEntry[] };
}

export class HarParseError extends Error {}

export function parseHar(text: string): Har {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HarParseError("This is not valid JSON. Export the capture again as a .har file.");
  }
  const entries = (data as Partial<Har> | null)?.log?.entries;
  if (!Array.isArray(entries)) {
    throw new HarParseError("This JSON is not a HAR file: it has no log.entries list.");
  }
  // A HAR comes from a customer's machine, so treat it as untrusted: keep only
  // entries with the fields we rely on, and normalise the optional lists.
  return { log: { entries: entries.filter(isUsableEntry).map(normaliseEntry) } };
}

function isUsableEntry(entry: unknown): entry is HarEntry {
  const e = entry as Partial<HarEntry> | null;
  return (
    typeof e?.request?.method === "string" &&
    typeof e.request.url === "string" &&
    typeof e.response === "object" &&
    e.response !== null
  );
}

function normaliseEntry(entry: HarEntry): HarEntry {
  return {
    ...entry,
    request: { ...entry.request, headers: nameValues(entry.request.headers) },
    response: {
      ...entry.response,
      status: Number(entry.response.status) || 0,
      headers: nameValues(entry.response.headers),
    },
  };
}

function nameValues(list: unknown): NameValue[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => typeof item?.name === "string")
    .map((item) => ({ name: item.name, value: String(item.value ?? "") }));
}

export function headerValue(headers: NameValue[], name: string): string | undefined {
  const wanted = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === wanted)?.value;
}

export function responseText(entry: HarEntry): string | undefined {
  const content = entry.response.content;
  if (typeof content?.text !== "string") return undefined;
  if (content.encoding !== "base64") return content.text;
  try {
    const bytes = Uint8Array.from(atob(content.text), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

export type RequestBody =
  | { kind: "none" }
  | { kind: "json"; value: unknown }
  | { kind: "form"; fields: NameValue[] }
  | { kind: "text"; text: string };

export function parseRequestBody(entry: HarEntry): RequestBody {
  const postData = entry.request.postData;
  if (!postData) return { kind: "none" };
  const mimeType = (postData.mimeType ?? "").toLowerCase();
  const text = postData.text ?? "";

  const params = nameValues(postData.params);
  if (params.length > 0) return { kind: "form", fields: params };
  if (mimeType.includes("x-www-form-urlencoded")) {
    return { kind: "form", fields: parseUrlEncoded(text) };
  }
  if (mimeType.includes("json") || /^\s*[[{]/.test(text)) {
    try {
      return { kind: "json", value: JSON.parse(text) };
    } catch {
      // Fall through: it only looked like JSON.
    }
  }
  return text ? { kind: "text", text } : { kind: "none" };
}

export function parseUrlEncoded(text: string): NameValue[] {
  return [...new URLSearchParams(text)].map(([name, value]) => ({ name, value }));
}
