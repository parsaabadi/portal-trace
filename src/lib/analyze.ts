import { AuthSignal, detectAuth, looksSanitized } from "./auth";
import { Discriminator, EndpointGroup, groupCalls } from "./endpoints";
import { ApiCall, CallKind, selectApiCalls } from "./filter";
import { Har, NameValue, headerValue } from "./har";
import { HealthNote, checkHealth, isWrite } from "./health";
import { MASK, isSensitiveName, maskFields, maskJson, maskUrl, maskValue } from "./mask";
import { Prerequisite, tracePrerequisites } from "./provenance";
import { DATA_KEY, Shape, fieldsShape, inferShape, mergeShapes, placeholderFor } from "./shape";
import { SnippetRequest, isBrowserHeader } from "./snippet";

export interface Endpoint {
  /** Stable within one analysis: "e1" is the top-ranked endpoint. */
  id: string;
  method: string;
  host: string;
  path: string;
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
  /** The most recent captured call, secrets masked. Contains real values: on-screen use only. */
  example: SnippetRequest;
  /** The same request with every value replaced by a placeholder. Safe to export. */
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
// Header values that describe the API rather than the user, kept as-is in templates.
const DESCRIPTIVE_HEADERS = new Set(["content-type", "accept", "x-requested-with"]);
const MEDIA_TYPE_LIST = /^[\w/+.;=\-, *]{1,100}$/;

export function analyze(har: Har, markerInput: string[] = []): Analysis {
  const trimmed = [...new Set(markerInput.map((m) => m.trim()).filter(Boolean))];
  const markers = trimmed.filter((m) => m.length >= MIN_MARKER_LENGTH);
  const ignoredMarkers = trimmed.filter((m) => m.length < MIN_MARKER_LENGTH);

  const selection = selectApiCalls(har);
  const sanitized = looksSanitized(har);

  const endpoints = groupCalls(selection.calls, markers)
    .map((group) => ({
      endpoint: describeEndpoint(group, markers, sanitized, selection.textResponses),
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

interface Ranked {
  endpoint: Endpoint;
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
  textResponses: Parameters<typeof tracePrerequisites>[1],
): Endpoint {
  const { calls } = group;
  // Describe the endpoint by its most recent call that sent a body, if any did.
  const latest = calls.findLast((call) => call.body.kind !== "none") ?? calls[calls.length - 1];
  const auth = detectAuth(latest, sanitized);

  const query = mergeAll(calls.filter((c) => c.url.search).map((c) => fieldsShape(nameValues(c.url.searchParams))));
  const bodyShape = mergeAll(calls.map(requestBodyShape));
  const responseShape = mergeAll(calls.map(responseBodyShape));
  const requestContentType = headerValue(latest.entry.request.headers, "content-type") ?? latest.entry.request.postData?.mimeType;

  const endpoint: Omit<Endpoint, "example" | "template"> = {
    id: "",
    method: group.method,
    host: group.host,
    path: group.path,
    discriminator: group.discriminator,
    kind: group.kind,
    callCount: calls.length,
    statuses: [...new Set(calls.map((c) => c.entry.response.status))].sort((a, b) => a - b),
    query,
    requestBody: latest.body.kind === "none" ? undefined : { contentType: mediaType(requestContentType), shape: bodyShape },
    response: { contentType: mediaType(latest.entry.response.content?.mimeType), shape: responseShape },
    markersInRequest: markers.filter((m) => calls.some((c) => requestSearchText(c).includes(m.toLowerCase()))),
    markersInResponse: markers.filter((m) => calls.some((c) => c.responseText?.toLowerCase().includes(m.toLowerCase()))),
    auth,
    prerequisites: tracePrerequisites(latest, textResponses, markers),
  };
  return {
    ...endpoint,
    example: exampleRequest(latest, auth),
    template: templateRequest(endpoint, latest, auth),
  };
}

function mergeAll(shapes: (Shape | undefined)[]): Shape | undefined {
  return shapes.reduce<Shape | undefined>((merged, shape) => (merged && shape ? mergeShapes(merged, shape) : (merged ?? shape)), undefined);
}

function requestBodyShape(call: ApiCall): Shape | undefined {
  if (call.body.kind === "json") return inferShape(call.body.value);
  if (call.body.kind === "form") return fieldsShape(call.body.fields);
  return undefined;
}

function responseBodyShape(call: ApiCall): Shape | undefined {
  const text = call.responseText?.trim();
  if (!text || !/^[[{]/.test(text)) return undefined;
  try {
    return inferShape(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** Everything the request sent, decoded and lower-cased, for finding marker values. */
function requestSearchText(call: ApiCall): string {
  const parts = [decodeURIComponentSafe(call.url.pathname), ...[...call.url.searchParams].flat()];
  if (call.body.kind === "json") parts.push(JSON.stringify(call.body.value));
  if (call.body.kind === "form") parts.push(...call.body.fields.map((f) => f.value));
  if (call.body.kind === "text") parts.push(call.body.text);
  return parts.join("\n").toLowerCase();
}

function exampleRequest(call: ApiCall, auth: AuthSignal[]): SnippetRequest {
  const headers = call.entry.request.headers
    .filter((h) => !isBrowserHeader(h))
    .map((h) => ({ name: h.name, value: credentialPlaceholder(h.name) ?? maskValue(h.name, h.value) }));
  return {
    method: call.method,
    url: maskUrl(call.url),
    headers: withSessionCookie(headers, auth),
    body: exampleBody(call),
  };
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
  const keepDiscriminator = (field: NameValue): NameValue =>
    field.name === endpoint.discriminator?.name ? { name: field.name, value: endpoint.discriminator.value } : field;

  const queryFields = placeholderFields(endpoint.query).map(keepDiscriminator);
  const query = queryFields.map((f) => `${encodeURIComponent(f.name)}=${f.value}`).join("&");

  const headers = latest.entry.request.headers
    .filter((h) => !isBrowserHeader(h))
    .map((h) => ({
      name: h.name,
      value: credentialPlaceholder(h.name) ?? (isDescriptive(h) ? h.value : "<value>"),
    }));

  let body: SnippetRequest["body"] = { kind: "none" };
  const shape = endpoint.requestBody?.shape;
  if (latest.body.kind === "json" && shape) {
    const value = placeholderFor(shape);
    const d = endpoint.discriminator;
    body = { kind: "json", value: d && isRecord(value) && d.name in value ? { ...value, [d.name]: d.value } : value };
  } else if (latest.body.kind === "form") {
    body = { kind: "form", fields: placeholderFields(shape).map(keepDiscriminator), multipart: isMultipart(latest) };
  } else if (latest.body.kind === "text") {
    body = { kind: "text", text: "<body>" };
  }
  // Field names that looked like data were replaced by {key}; they are not real fields to send.
  if (body.kind === "form") body.fields = body.fields.filter((f) => f.name !== DATA_KEY);

  return {
    method: endpoint.method,
    url: `${latest.url.protocol}//${endpoint.host}${endpoint.path}${query ? `?${query}` : ""}`,
    headers: withSessionCookie(headers, auth),
    body,
  };
}

function placeholderFields(shape: Shape | undefined): NameValue[] {
  if (shape?.kind !== "object") return [];
  return Object.entries(shape.fields).map(([name, field]) => ({
    name,
    value: isSensitiveName(name) ? MASK : String(placeholderFor(field.shape)),
  }));
}

function isDescriptive(header: NameValue): boolean {
  return DESCRIPTIVE_HEADERS.has(header.name.toLowerCase()) && MEDIA_TYPE_LIST.test(header.value);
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

function mediaType(contentType: string | undefined): string {
  return contentType?.split(";")[0].trim().toLowerCase() || "unknown";
}

function nameValues(params: URLSearchParams): NameValue[] {
  return [...params].map(([name, value]) => ({ name, value }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
