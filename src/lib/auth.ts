import { ApiCall } from "./filter";
import { Har, asRecord, headerValue } from "./har";
import { isSensitiveName } from "./mask";

export interface AuthSignal {
  kind: "bearer" | "basic" | "cookie" | "csrf" | "api-key" | "stripped";
  detail: string;
}

const CSRF_NAME = /csrf|xsrf|requestverificationtoken|authenticity_token/i;
const CREDENTIAL_HEADERS = ["authorization", "cookie", "set-cookie"];

/**
 * Chrome's default "sanitized" HAR export removes the Cookie, Set-Cookie and
 * Authorization headers. A capture with none of them anywhere was probably
 * exported that way, though a portal that uses neither looks the same.
 */
export function looksSanitized(har: Har): boolean {
  const entries = har.log.entries;
  return (
    entries.length > 0 &&
    !entries.some((entry) =>
      [...entry.request.headers, ...entry.response.headers].some((h) =>
        CREDENTIAL_HEADERS.includes(h.name.toLowerCase()),
      ),
    )
  );
}

export function detectAuth(call: ApiCall, sanitized: boolean): AuthSignal[] {
  const signals: AuthSignal[] = [];
  const headers = call.entry.request.headers;

  const authorization = headerValue(headers, "authorization");
  if (authorization) {
    const scheme = authorization.split(/\s+/)[0].toLowerCase();
    if (scheme === "basic") signals.push({ kind: "basic", detail: "Authorization header, Basic scheme" });
    else signals.push({ kind: "bearer", detail: `Authorization header, ${scheme === "bearer" ? "Bearer token" : "custom scheme"}` });
  }

  const cookie = headerValue(headers, "cookie");
  if (cookie) {
    const names = cookie.split(";").filter((part) => part.includes("=")).map((part) => part.split("=")[0].trim());
    signals.push({ kind: "cookie", detail: `Cookies sent: ${names.join(", ")}` });
  }

  for (const header of headers) {
    const name = header.name.toLowerCase();
    if (CREDENTIAL_HEADERS.includes(name) || name.startsWith(":")) continue;
    if (CSRF_NAME.test(name)) signals.push({ kind: "csrf", detail: `CSRF token in header ${header.name}` });
    // Judged by the header's name alone, so worded as a guess.
    else if (isSensitiveName(name)) signals.push({ kind: "api-key", detail: `Header ${header.name} looks like a credential` });
  }

  // CSRF_NAME is tested against the whole label; "query parameter" and "field" cannot match it.
  const fields = [
    ...[...call.url.searchParams.keys()].map((name) => `query parameter ${name}`),
    ...(call.body.kind === "form" ? call.body.fields.map((f) => `form field ${f.name}`) : []),
    ...(call.body.kind === "json" ? Object.keys(asRecord(call.body.value) ?? {}).map((name) => `body field ${name}`) : []),
  ];
  for (const field of new Set(fields)) {
    if (CSRF_NAME.test(field)) signals.push({ kind: "csrf", detail: `CSRF token in ${field}` });
  }

  // A header-token API has its credential in plain sight; nothing was stripped from it.
  if (sanitized && !signals.some((signal) => signal.kind === "api-key")) {
    signals.push({
      kind: "stripped",
      detail: "No Cookie or Authorization header in this capture, as in a sanitized export. The session is probably cookie-based.",
    });
  }
  return signals;
}
