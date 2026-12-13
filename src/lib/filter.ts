import { Har, HarEntry, RequestBody, parseRequestBody, responseText } from "./har";

// "api":  XHR/fetch call made by the page's JavaScript.
// "form": a page submitted with a non-GET method (classic form post).
// "page": a page fetched with query parameters, the legacy equivalent of a read API.
export type CallKind = "api" | "form" | "page";

export interface ApiCall {
  /** Position in the capture; later calls have higher numbers. */
  index: number;
  kind: CallKind;
  method: string;
  url: URL;
  entry: HarEntry;
  body: RequestBody;
  responseText?: string;
}

export interface Selection {
  calls: ApiCall[];
  /** The portal's host: the one most of the traffic went to. */
  siteHost: string;
  hiddenThirdPartyHosts: string[];
  /** Earlier text responses, including plain pages, for tracing where tokens came from. */
  textResponses: { index: number; method: string; url: URL; text: string }[];
}

const STATIC_EXTENSION = /\.(js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|mp4|webm)$/i;
const STATIC_MIME = /^(image|font|video|audio)\/|javascript|css|wasm/i;
const TEXT_MIME = /json|html|xml|text\/plain/i;

export function selectApiCalls(har: Har): Selection {
  const candidates: ApiCall[] = [];
  const textResponses: Selection["textResponses"] = [];

  har.log.entries.forEach((entry, index) => {
    const url = parseHttpUrl(entry.request.url);
    if (!url) return;
    const method = entry.request.method.toUpperCase();
    const text = responseText(entry);

    if (text && TEXT_MIME.test(entry.response.content?.mimeType ?? "")) {
      textResponses.push({ index, method, url, text });
    }
    const kind = classify(entry, method, url);
    if (kind) {
      candidates.push({ index, kind, method, url, entry, body: parseRequestBody(entry), responseText: text });
    }
  });

  const siteHost = mostCommonHost(candidates);
  const calls = candidates.filter((call) => isSameSite(call.url.hostname, siteHost));
  const hiddenThirdPartyHosts = [
    ...new Set(candidates.filter((c) => !calls.includes(c)).map((c) => c.url.hostname)),
  ];
  return {
    calls,
    siteHost,
    hiddenThirdPartyHosts,
    textResponses: textResponses.filter((r) => isSameSite(r.url.hostname, siteHost)),
  };
}

function parseHttpUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

function classify(entry: HarEntry, method: string, url: URL): CallKind | undefined {
  if (method === "OPTIONS") return undefined; // CORS preflight, never the call itself
  const type = entry._resourceType;

  if (type === "xhr" || type === "fetch") return "api";
  if (type === "document") return documentKind(method, url);
  if (type) return undefined; // script, stylesheet, image, font, websocket, ...

  // Not a Chrome export: fall back to what the request and response look like.
  const mimeType = entry.response.content?.mimeType ?? "";
  if (STATIC_EXTENSION.test(url.pathname) || STATIC_MIME.test(mimeType)) return undefined;
  if (/html/i.test(mimeType)) return documentKind(method, url);
  return "api";
}

function documentKind(method: string, url: URL): CallKind | undefined {
  if (method !== "GET") return "form";
  return url.search ? "page" : undefined;
}

function mostCommonHost(calls: ApiCall[]): string {
  const counts = new Map<string, number>();
  for (const call of calls) counts.set(call.url.hostname, (counts.get(call.url.hostname) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

// Same host, or same last two labels (app.portal.com and api.portal.com).
// This is an approximation: it is wrong for suffixes like .co.uk, where it
// errs towards keeping a request rather than hiding it.
export function isSameSite(host: string, siteHost: string): boolean {
  if (host === siteHost) return true;
  const isIp = (h: string) => /^[\d.]+$/.test(h) || h.includes(":");
  if (isIp(host) || isIp(siteHost)) return false;
  const site = (h: string) => h.split(".").slice(-2).join(".");
  return host.includes(".") && site(host) === site(siteHost);
}
