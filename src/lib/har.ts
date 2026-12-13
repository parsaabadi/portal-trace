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
    content?: { mimeType?: string; text?: string; encoding?: string };
  };
}

export interface Har {
  log: { entries: HarEntry[] };
}

export class HarParseError extends Error {}

const HTTP_METHOD = /^[A-Za-z]{1,10}$/;
const HEADER_NAME = /^[\w!#$%&'*+.^`|~:-]+$/;
const MAX_JSON_DEPTH = 64;

/**
 * A HAR comes from a customer's machine, so it is untrusted. Parsing rebuilds
 * every entry from the fields we read, with the types we expect, and drops
 * entries that are unusable. Nothing downstream needs to re-check types.
 */
export function parseHar(text: string): Har {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HarParseError("This is not valid JSON. Export the capture again as a .har file.");
  }
  const entries = record(record(data)?.log)?.entries;
  if (!Array.isArray(entries)) {
    throw new HarParseError("This JSON is not a HAR file: it has no log.entries list.");
  }
  return { log: { entries: entries.map(toEntry).filter((entry) => entry !== undefined) } };
}

function toEntry(raw: unknown): HarEntry | undefined {
  const request = record(record(raw)?.request);
  const response = record(record(raw)?.response);
  const method = text(request?.method);
  const url = text(request?.url);
  if (!request || !response || !url || !method || !HTTP_METHOD.test(method)) return undefined;

  const postData = record(request.postData);
  const content = record(response.content);
  return {
    startedDateTime: text(record(raw)?.startedDateTime),
    _resourceType: text(record(raw)?._resourceType),
    request: {
      method: method.toUpperCase(),
      url,
      headers: headers(request.headers),
      postData: postData && {
        mimeType: text(postData.mimeType),
        text: text(postData.text),
        params: nameValues(postData.params),
      },
    },
    response: {
      status: Math.trunc(Number(response.status)) || 0,
      headers: headers(response.headers),
      content: content && {
        mimeType: text(content.mimeType),
        text: text(content.text),
        encoding: text(content.encoding),
      },
    },
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function nameValues(list: unknown): NameValue[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const name = text(record(item)?.name);
    return name === undefined ? [] : [{ name, value: String(record(item)?.value ?? "") }];
  });
}

/** Header names limited to legal characters and values to one line, so they are safe to print in code. */
function headers(list: unknown): NameValue[] {
  return nameValues(list)
    .filter((header) => HEADER_NAME.test(header.name))
    .map((header) => ({ name: header.name, value: header.value.replace(/[\r\n\0]+/g, " ") }));
}

export function headerValue(headers: NameValue[], name: string): string | undefined {
  const wanted = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === wanted)?.value;
}

export function responseText(entry: HarEntry): string | undefined {
  const content = entry.response.content;
  if (content?.text === undefined) return undefined;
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
  /** A body we cannot parse into fields (XML, plain text), so we cannot mask it either. */
  | { kind: "text"; text: string };

const URL_ENCODED = /^[^=&\s<>{}]+=[^&\s]*(&[^=&\s<>{}]+=[^&\s]*)*$/;

export function parseRequestBody(entry: HarEntry): RequestBody {
  const postData = entry.request.postData;
  if (!postData) return { kind: "none" };
  const mimeType = (postData.mimeType ?? "").toLowerCase();
  const body = postData.text ?? "";

  if (postData.params && postData.params.length > 0) return { kind: "form", fields: postData.params };
  if (mimeType.includes("multipart/form-data")) {
    const fields = parseMultipart(body, postData.mimeType ?? "");
    if (fields.length > 0) return { kind: "form", fields };
  }
  if (mimeType.includes("json") || /^\s*[[{]/.test(body)) {
    try {
      const value: unknown = JSON.parse(body);
      // Deeper than any real API body: refuse it rather than recurse into it.
      if (!isDeeperThan(value, MAX_JSON_DEPTH)) return { kind: "json", value };
    } catch {
      // Fall through: it only looked like JSON.
    }
  }
  if (mimeType.includes("x-www-form-urlencoded") || URL_ENCODED.test(body)) {
    return { kind: "form", fields: [...new URLSearchParams(body)].map(([name, value]) => ({ name, value })) };
  }
  return body ? { kind: "text", text: body } : { kind: "none" };
}

/** Chrome exports multipart bodies as raw text. File contents are replaced by a note. */
function parseMultipart(body: string, contentType: string): NameValue[] {
  const boundary = /boundary="?([^";]+)/i.exec(contentType)?.[1];
  if (!boundary) return [];
  return body.split(`--${boundary}`).flatMap((part) => {
    const [head, ...rest] = part.split(/\r?\n\r?\n/);
    const name = /\bname="([^"]*)"/i.exec(head)?.[1];
    if (name === undefined) return [];
    const value = /\bfilename="/i.test(head) ? "(file)" : rest.join("\n\n").replace(/\r?\n$/, "");
    return [{ name, value }];
  });
}

function isDeeperThan(value: unknown, limit: number): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (limit === 0) return true;
  return Object.values(value).some((child) => isDeeperThan(child, limit - 1));
}
