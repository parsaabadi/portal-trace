import { Har, HarEntry, RequestBody, headerValue, parseRequestBody, responseText } from "./har";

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
  /**
   * True when the capture recorded this call under the URL it redirected to. `url` is then that
   * URL, and the address the call was sent to is not in the capture.
   */
  urlIsRedirectTarget?: true;
}

/** A response with a readable body, kept for tracing where request values came from. */
export interface TextResponse {
  index: number;
  method: string;
  url: URL;
  text: string;
}

export interface CallSelection {
  calls: ApiCall[];
  /** The portal's host. Calls to other sites are left out. */
  siteHost: string;
  /** The other hosts that received calls, most-called first. */
  hiddenHosts: { host: string; calls: number }[];
  /** Includes plain page loads: hidden form tokens are issued there. */
  textResponses: TextResponse[];
}

const STATIC_EXTENSION = /\.(js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|mp4|webm)$/i;
const STATIC_MIME = /^(image|font|video|audio)\/|javascript|css|wasm/i;
const TEXT_MIME = /json|html|xml|text\/plain/i;

export function selectApiCalls(har: Har): CallSelection {
  const candidates: ApiCall[] = [];
  const textResponses: TextResponse[] = [];

  har.log.entries.forEach((entry, index) => {
    const url = parseHttpUrl(entry.request.url);
    if (!url) return;
    const method = entry.request.method;
    const text = responseText(entry);

    if (text && TEXT_MIME.test(entry.response.content?.mimeType ?? "")) {
      // PHP writes "/" in JSON as "\/". Tracing compares text, so a token with a slash would not be found.
      textResponses.push({ index, method, url, text: text.replaceAll("\\/", "/") });
    }
    // Safari records a redirected request as one entry: the URL and GET method of the page it
    // redirected to, with the body of the original request. A browser never sends a body with a
    // GET, so such an entry is a POST whose own URL the capture does not hold.
    const body = parseRequestBody(entry);
    const redirected = method === "GET" && body.kind !== "none";
    const sentAs = redirected ? "POST" : method;
    const kind = classify(entry, sentAs, url);
    if (kind) {
      candidates.push({ index, kind, method: sentAs, url, entry, body, responseText: text, urlIsRedirectTarget: redirected || undefined });
    }
  });

  const siteHost = findSiteHost(har, candidates);
  const onSite = (host: string) => isSameSite(host, siteHost);
  const otherHosts = candidates.map((call) => call.url.hostname).filter((host) => !onSite(host));
  return {
    calls: candidates.filter((call) => onSite(call.url.hostname)),
    siteHost,
    hiddenHosts: countValues(otherHosts).map(([host, calls]) => ({ host, calls })),
    textResponses: textResponses.filter((response) => onSite(response.url.hostname)),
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
  if (method === "CONNECT" || entry.response.status === 101) return undefined; // proxy tunnel, WebSocket handshake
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

// Every request a page makes, including those to third parties, names the page
// in its Referer or Origin header. So the most common host there is the portal,
// even when analytics calls outnumber the portal's own.
//
// Two cases fall back to the host that received the most calls: a capture
// without those headers, and a page whose API lives on a different domain, so
// that nothing was called on the page's own site.
function findSiteHost(har: Har, calls: ApiCall[]): string {
  const pageHosts = har.log.entries.flatMap((entry) => {
    const page = headerValue(entry.request.headers, "referer") ?? headerValue(entry.request.headers, "origin");
    const host = page && parseHttpUrl(page)?.hostname;
    return host ? [host] : [];
  });
  const callHosts = calls.map((call) => call.url.hostname);
  const pageHost = mostCommon(pageHosts);
  if (pageHost && callHosts.some((host) => isSameSite(host, pageHost))) return pageHost;
  return mostCommon(callHosts) ?? pageHost ?? "";
}

/** Distinct values with how often each occurs, most frequent first. */
function countValues(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function mostCommon(values: string[]): string | undefined {
  return countValues(values)[0]?.[0];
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
