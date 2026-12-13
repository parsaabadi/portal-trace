import { NameValue } from "./har";

/** A request ready to be rendered as code. Built by analyze.ts, with secrets already masked. */
export interface SnippetRequest {
  method: string;
  url: string;
  headers: NameValue[];
  body:
    | { kind: "none" }
    | { kind: "json"; value: unknown }
    | { kind: "form"; fields: NameValue[]; multipart: boolean }
    | { kind: "text"; text: string };
}

// Headers the browser adds by itself. They say nothing about the API.
const BROWSER_HEADER =
  /^(:|sec-|proxy-)|^(user-agent|accept-encoding|accept-language|connection|host|content-length|referer|origin|pragma|cache-control|priority|dnt|upgrade-insecure-requests|if-none-match|if-modified-since|te)$/i;

export function isBrowserHeader(header: NameValue): boolean {
  // A wildcard Accept is the browser's default; a specific one ("application/json") is part of the API.
  return BROWSER_HEADER.test(header.name) || (header.name.toLowerCase() === "accept" && header.value.includes("*/*"));
}

export function toCurl(request: SnippetRequest): string {
  // --globoff: curl otherwise expands {} and [] in the URL, which templated paths and PHP-style queries contain.
  const method = request.method === "GET" ? "" : ` -X ${request.method}`;
  const parts = [`curl --globoff${method} ${shellQuote(request.url)}`];
  for (const header of sentHeaders(request)) parts.push(`-H ${shellQuote(`${header.name}: ${header.value}`)}`);

  const body = request.body;
  if (body.kind === "json") parts.push(`--data-raw ${shellQuote(JSON.stringify(body.value))}`);
  if (body.kind === "text") parts.push(`--data-raw ${shellQuote(body.text)}`);
  if (body.kind === "form") {
    // --form-string, not -F: with -F a value starting with "@" makes curl upload a local file.
    const flag = body.multipart ? "--form-string" : "--data-urlencode";
    for (const field of body.fields) parts.push(`${flag} ${shellQuote(`${field.name}=${field.value}`)}`);
  }
  return parts.join(" \\\n  ");
}

/**
 * Code for the browser: pasted into the portal's DevTools console, it repeats
 * the call inside the logged-in session. A browser refuses to set a Cookie
 * header, so the session cookie is sent with `credentials` instead.
 */
export function toFetch(request: SnippetRequest): string {
  const isCookie = (header: NameValue) => header.name.toLowerCase() === "cookie";
  const sent = sentHeaders(request);
  const headers = Object.fromEntries(sent.filter((h) => !isCookie(h)).map((h) => [h.name, h.value]));
  const options = [`  method: ${JSON.stringify(request.method)},`];
  if (sent.some(isCookie)) options.push(`  credentials: "include",`);
  if (Object.keys(headers).length > 0) options.push(`  headers: ${indent(JSON.stringify(headers, null, 2))},`);

  const body = request.body;
  let setup = "";
  if (body.kind === "json") options.push(`  body: JSON.stringify(${indent(JSON.stringify(body.value, null, 2))}),`);
  if (body.kind === "text") options.push(`  body: ${JSON.stringify(body.text)},`);
  if (body.kind === "form") {
    const type = body.multipart ? "FormData" : "URLSearchParams";
    const appends = body.fields.map((f) => `body.append(${JSON.stringify(f.name)}, ${JSON.stringify(f.value)});`);
    setup = [`const body = new ${type}();`, ...appends, ""].join("\n") + "\n";
    options.push("  body,");
  }
  return `${setup}const response = await fetch(${JSON.stringify(request.url)}, {\n${options.join("\n")}\n});`;
}

// curl and fetch generate the Content-Type of a form body themselves, and a
// copied multipart header would carry a boundary that no longer matches.
function sentHeaders(request: SnippetRequest): NameValue[] {
  return request.body.kind === "form"
    ? request.headers.filter((h) => h.name.toLowerCase() !== "content-type")
    : request.headers;
}

function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

function indent(text: string): string {
  return text.replaceAll("\n", "\n  ");
}
