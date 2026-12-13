import { ApiCall } from "./filter";
import { Har, headerValue } from "./har";
import { isSensitiveName } from "./mask";

export interface AuthSignal {
  kind: "bearer" | "basic" | "cookie" | "csrf" | "api-key" | "stripped";
  detail: string;
}

const CSRF_NAME = /csrf|xsrf|requestverificationtoken|authenticity_token/i;
const CREDENTIAL_HEADERS = ["authorization", "cookie", "set-cookie"];

/**
 * Chrome's default "sanitized" HAR export removes the Cookie, Set-Cookie and
 * Authorization headers. A capture with none of them anywhere was almost
 * certainly exported that way.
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
    signals.push(
      scheme === "basic"
        ? { kind: "basic", detail: "Authorization: Basic header" }
        : { kind: "bearer", detail: `Authorization: ${scheme === "bearer" ? "Bearer" : "custom"} token header` },
    );
  }

  const cookie = headerValue(headers, "cookie");
  if (cookie) {
    const names = cookie.split(";").filter((part) => part.includes("=")).map((part) => part.split("=")[0].trim());
    signals.push({ kind: "cookie", detail: `Session cookies: ${names.join(", ")}` });
  }

  for (const header of headers) {
    const name = header.name.toLowerCase();
    if (CREDENTIAL_HEADERS.includes(name) || name.startsWith(":")) continue;
    if (CSRF_NAME.test(name)) signals.push({ kind: "csrf", detail: `CSRF token in header ${header.name}` });
    else if (isSensitiveName(name)) signals.push({ kind: "api-key", detail: `Credential in header ${header.name}` });
  }

  const fieldNames = [
    ...[...call.url.searchParams.keys()].map((name) => `query parameter ${name}`),
    ...(call.body.kind === "form" ? call.body.fields.map((f) => `form field ${f.name}`) : []),
    ...(call.body.kind === "json" && call.body.value && typeof call.body.value === "object"
      ? Object.keys(call.body.value).map((name) => `body field ${name}`)
      : []),
  ];
  for (const field of new Set(fieldNames)) {
    if (CSRF_NAME.test(field)) signals.push({ kind: "csrf", detail: `CSRF token in ${field}` });
  }

  // A header-token API has its credential in plain sight; nothing was stripped from it.
  if (sanitized && !signals.some((signal) => signal.kind === "api-key")) {
    signals.push({
      kind: "stripped",
      detail:
        "No Cookie or Authorization headers in this capture, which is what a sanitized export looks like. " +
        "The session is most likely cookie-based; a full export would confirm it.",
    });
  }
  return signals;
}
