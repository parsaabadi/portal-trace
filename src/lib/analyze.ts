import { AuthSignal, detectAuth, looksSanitized } from "./auth";
import { Discriminator, EndpointGroup, groupCalls, safeDecode, templatePath } from "./endpoints";
import { ApiCall, CallKind, TextResponse, selectApiCalls } from "./filter";
import { Har, NameValue, asRecord, headerValue } from "./har";
import { HealthNote, checkHealth, isWrite } from "./health";
import { maskFields, maskJson, maskUrl, maskValue } from "./mask";
import { FirstSeenCache, Prerequisite, tracePrerequisites } from "./provenance";
import { DATA_KEY, Shape, fieldsShape, inferShape, mergeAll, placeholderFor } from "./shape";
import { SnippetRequest, isBrowserHeader } from "./snippet";

export interface Endpoint {
  /** Stable within one analysis: "e1" is the top-ranked endpoint. */
  id: string;
  method: string;
  host: string;
  path: string;
  /**
   * Present when the capture recorded the call under the URL it redirected to, as Safari does.
   * `path` is then that URL's, and the address the call was sent to is unknown. `postedFrom` is
   * the page that sent it, where the form with that address is.
   */
  redirected?: { postedFrom?: string };
  discriminator?: Discriminator;
  kind: CallKind;
  callCount: number;
  statuses: number[];
  query?: Shape;
  requestBody?: { contentType: string; shape?: Shape };
  response: { contentType: string; shape?: Shape };
  /** Markers found in the request (the user's input was sent here) or only in the response. */
  markersInRequest: string[];
  markersInResponse: string[];
  auth: AuthSignal[];
  prerequisites: Prerequisite[];
  /** The most recent successful call, credentials masked. Contains captured values: for the screen only. */
  example: SnippetRequest;
  /** The same request with every value replaced by a placeholder. Host, path and field names are kept. */
  template: SnippetRequest;
}

export interface Analysis {
  siteHost: string;
  totalEntries: number;
  endpoints: Endpoint[];
  health: HealthNote[];
}

const MIN_MARKER_LENGTH = 3;
const SESSION_COOKIE = "<SESSION_COOKIE>";
const UNKNOWN_URL = "<FORM_ACTION_URL>";
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+$/;
// The route's schema accepts 100 characters. A longer one would make it refuse the whole request.
const MAX_MEDIA_TYPE_CHARS = 100;
// Headers whose value describes the API rather than the user. A template keeps
// the value only in the form listed here; anything else could be data.
const MEDIA_TYPE_LIST = /^[\w.+*-]+\/[\w.+*-]+(\s*[;,]\s*([\w.+*-]+\/[\w.+*-]+|q=[\d.]+|charset=[\w-]+))*$/i;
const DESCRIPTIVE_HEADERS = new Map([
  ["content-type", MEDIA_TYPE_LIST],
  ["accept", MEDIA_TYPE_LIST],
  ["x-requested-with", /^XMLHttpRequest$/],
]);

export function analyze(har: Har, markerInput: string[] = []): Analysis {
  const trimmed = [...new Set(markerInput.map((m) => m.trim()).filter(Boolean))];
  const markers = trimmed.filter((m) => m.length >= MIN_MARKER_LENGTH);
  const ignoredMarkers = trimmed.filter((m) => m.length < MIN_MARKER_LENGTH);

  const selection = selectApiCalls(har);
  const sanitized = looksSanitized(har);
  const firstSeen: FirstSeenCache = new Map();

  const endpoints = groupCalls(selection.calls, markers)
    .map((group) => ({
      endpoint: describeEndpoint(group, markers, sanitized, selection.textResponses, firstSeen),
      lastIndex: group.calls[group.calls.length - 1].index,
    }))
    .sort(byRelevance)
    .map(({ endpoint }, position) => ({ ...endpoint, id: `e${position + 1}` }));

  const markersFound = new Set(endpoints.flatMap((e) => [...e.markersInRequest, ...e.markersInResponse]));
  return {
    siteHost: selection.siteHost,
    totalEntries: har.log.entries.length,
    endpoints,
    health: checkHealth({ har, selection, sanitized, markers, ignoredMarkers, markersFound }),
  };
}

type Described = Omit<Endpoint, "id">;

interface Ranked {
  endpoint: Described;
  /** Position in the capture of the endpoint's most recent call. */
  lastIndex: number;
}

// Ranking is a plain sort, most telling signal first:
// 1. the request carried a value the user typed, 2. it changes data,
// 3. the response echoed a typed value, 4. it happened later in the capture.
function byRelevance(a: Ranked, b: Ranked): number {
  return (
    b.endpoint.markersInRequest.length - a.endpoint.markersInRequest.length ||
    Number(isWrite(b.endpoint.method)) - Number(isWrite(a.endpoint.method)) ||
    b.endpoint.markersInResponse.length - a.endpoint.markersInResponse.length ||
    b.lastIndex - a.lastIndex
  );
}

function describeEndpoint(
  group: EndpointGroup,
  markers: string[],
  sanitized: boolean,
  textResponses: TextResponse[],
  firstSeen: FirstSeenCache,
): Described {
  const { calls } = group;
  // Describe the endpoint by its most recent call that sent a body, if any did.
  // A rejected call (a validation error, a missing token) is not the one to copy, so failures count only when nothing succeeded.
  const succeeded = calls.filter((call) => call.entry.response.status >= 200 && call.entry.response.status < 400);
  const usable = succeeded.length > 0 ? succeeded : calls;
  const latest = usable.findLast((call) => call.body.kind !== "none") ?? usable[usable.length - 1];
  const auth = detectAuth(latest, sanitized, markers);

  const query = mergeAll(usable.filter((c) => c.url.search).map((c) => fieldsShape(queryFields(c.url), markers)));
  const bodyShape = mergeAll(usable.map((c) => requestBodyShape(c, markers)).filter((shape) => shape !== undefined));
  const responseShape = mergeAll(usable.map((c) => responseBodyShape(c, markers)).filter((shape) => shape !== undefined));
  const requestContentType = headerValue(latest.entry.request.headers, "content-type") ?? latest.entry.request.postData?.mimeType;
  const requestTexts = calls.map(requestSearchText);
  const responseTexts = calls.map((call) => call.responseText?.toLowerCase() ?? "");
  const foundIn = (texts: string[]) => markers.filter((marker) => texts.some((text) => text.includes(marker.toLowerCase())));

  const endpoint = {
    method: group.method,
    host: group.host,
    path: group.path,
    redirected: latest.urlIsRedirectTarget && { postedFrom: refererPath(latest, markers) },
    discriminator: group.discriminator,
    kind: group.kind,
    callCount: calls.length,
    statuses: [...new Set(calls.map((c) => c.entry.response.status))].sort((a, b) => a - b),
    query,
    requestBody: latest.body.kind === "none" ? undefined : { contentType: mediaType(requestContentType), shape: bodyShape },
    response: { contentType: mediaType(latest.entry.response.content?.mimeType), shape: responseShape },
    markersInRequest: foundIn(requestTexts),
    markersInResponse: foundIn(responseTexts),
    auth,
    prerequisites: tracePrerequisites(latest, textResponses, markers, firstSeen),
  };
  return {
    ...endpoint,
    example: exampleRequest(latest, auth),
    template: templateRequest(endpoint, latest, auth),
  };
}

function requestBodyShape(call: ApiCall, markers: string[]): Shape | undefined {
  if (call.body.kind === "json") return inferShape(call.body.value, markers);
  if (call.body.kind === "form") return fieldsShape(call.body.fields, markers);
  return undefined;
}

function responseBodyShape(call: ApiCall, markers: string[]): Shape | undefined {
  const text = call.responseText?.trim();
  if (!text || !/^[[{]/.test(text)) return undefined;
  try {
    return inferShape(JSON.parse(text), markers);
  } catch {
    return undefined;
  }
}

/** Everything the request sent, decoded and lower-cased, for finding marker values. */
function requestSearchText(call: ApiCall): string {
  let body = "";
  if (call.body.kind === "json") body = JSON.stringify(call.body.value);
  if (call.body.kind === "form") body = call.body.fields.map((field) => field.value).join("\n");
  if (call.body.kind === "text") body = call.body.text;
  const path = safeDecode(call.url.pathname);
  return [path, path.replaceAll("+", " "), ...[...call.url.searchParams].flat(), body].join("\n").toLowerCase();
}

function exampleRequest(call: ApiCall, auth: AuthSignal[]): SnippetRequest {
  const headers = call.entry.request.headers
    .filter((h) => !isBrowserHeader(h))
    .map((h) => ({ name: h.name, value: credentialPlaceholder(h.name) ?? maskValue(h.name, h.value) }));
  return {
    method: call.method,
    url: call.urlIsRedirectTarget ? UNKNOWN_URL : maskUrl(call.url),
    headers: withSessionCookie(headers, auth),
    body: exampleBody(call),
  };
}

function refererPath(call: ApiCall, markers: string[]): string | undefined {
  const referer = headerValue(call.entry.request.headers, "referer");
  return referer && URL.canParse(referer) ? templatePath(new URL(referer).pathname, markers) : undefined;
}

function exampleBody(call: ApiCall): SnippetRequest["body"] {
  const body = call.body;
  if (body.kind === "json") return { kind: "json", value: maskJson(body.value) };
  if (body.kind === "form") return { kind: "form", fields: maskFields(body.fields), multipart: isMultipart(call) };
  // Unparsed text (XML, SOAP) cannot be masked field by field, so it is not displayed.
  if (body.kind === "text") return { kind: "text", text: `<${body.text.length} characters of ${mediaType(call.entry.request.postData?.mimeType)}, not shown>` };
  return body;
}

function templateRequest(
  endpoint: Pick<Endpoint, "method" | "host" | "path" | "discriminator" | "query" | "requestBody">,
  latest: ApiCall,
  auth: AuthSignal[],
): SnippetRequest {
  const query = placeholderFields(endpoint.query, endpoint.discriminator)
    .map((field) => `${encodeURIComponent(field.name)}=${field.value}`)
    .join("&");

  const headers = latest.entry.request.headers
    .filter((h) => !isBrowserHeader(h))
    .map((h) => ({
      name: h.name,
      value: credentialPlaceholder(h.name) ?? (isDescriptive(h) ? h.value : "<value>"),
    }));

  return {
    method: endpoint.method,
    url: latest.urlIsRedirectTarget ? UNKNOWN_URL : `${latest.url.protocol}//${endpoint.host}${endpoint.path}${query ? `?${query}` : ""}`,
    headers: withSessionCookie(headers, auth),
    body: templateBody(endpoint, latest),
  };
}

function templateBody(endpoint: Pick<Endpoint, "discriminator" | "requestBody">, latest: ApiCall): SnippetRequest["body"] {
  const shape = endpoint.requestBody?.shape;
  const operation = endpoint.discriminator;
  if (latest.body.kind === "json" && shape) {
    const value = placeholderFor(shape);
    const fields = asRecord(value);
    return { kind: "json", value: operation && fields && operation.name in fields ? { ...fields, [operation.name]: operation.value } : value };
  }
  if (latest.body.kind === "form") {
    return { kind: "form", fields: placeholderFields(shape, operation), multipart: isMultipart(latest) };
  }
  return latest.body.kind === "text" ? { kind: "text", text: "<body>" } : { kind: "none" };
}

/** A flat shape as name=placeholder pairs. The operation name is kept, since it selects the endpoint. */
function placeholderFields(shape: Shape | undefined, operation: Discriminator | undefined): NameValue[] {
  if (shape?.kind !== "object") return [];
  return Object.entries(shape.fields)
    // A field name that looked like data was replaced by {key}; it is not a real field to send.
    .filter(([name]) => name !== DATA_KEY)
    .map(([name, field]) => ({
      name,
      value: name === operation?.name ? operation.value : String(placeholderFor(field.shape)),
    }));
}

function isDescriptive(header: NameValue): boolean {
  return DESCRIPTIVE_HEADERS.get(header.name.toLowerCase())?.test(header.value) ?? false;
}

function credentialPlaceholder(headerName: string): string | undefined {
  return headerName.toLowerCase() === "cookie" ? SESSION_COOKIE : undefined;
}

/** A sanitized export has no Cookie header; add the placeholder so the snippet shows it is needed. */
function withSessionCookie(headers: NameValue[], auth: AuthSignal[]): NameValue[] {
  return auth.some((signal) => signal.kind === "stripped") ? [...headers, { name: "Cookie", value: SESSION_COOKIE }] : headers;
}

function isMultipart(call: ApiCall): boolean {
  return /multipart/i.test(call.entry.request.postData?.mimeType ?? "");
}

/** The bare media type, or "unknown". The capture's value is not passed through unless it is one of ordinary length. */
function mediaType(contentType: string | undefined): string {
  const type = contentType?.split(";")[0].trim().toLowerCase() ?? "";
  return MEDIA_TYPE.test(type) && type.length <= MAX_MEDIA_TYPE_CHARS ? type : "unknown";
}

/** Query parameters as fields. One written without "=", as in "lookup.php?smith", is a value, not a name. */
function queryFields(url: URL): NameValue[] {
  const bare = new Set(url.search.slice(1).split("&").filter((part) => !part.includes("=")).map(safeDecode));
  return [...url.searchParams].map(([name, value]) => ({ name: bare.has(name) ? DATA_KEY : name, value }));
}
