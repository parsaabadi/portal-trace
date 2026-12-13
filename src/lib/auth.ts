import { ApiCall } from "./filter";
import { Har, asRecord, headerValue } from "./har";
import { isSecret, isSensitiveName } from "./mask";
import { fieldName } from "./shape";

export interface AuthSignal {
  kind: "bearer" | "basic" | "cookie" | "csrf" | "api-key" | "stripped";
  detail: string;
}

const CSRF_NAME = /csrf|xsrf|requestverificationtoken|authenticity_token/i;
const CREDENTIAL_HEADERS = ["authorization", "cookie", "set-cookie"];
// Headers that end in "key" without being one.
const NOT_A_CREDENTIAL = /idempotency|websocket/;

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

export function detectAuth(call: ApiCall, sanitized: boolean, markers: string[] = []): AuthSignal[] {
  const signals: AuthSignal[] = [];
  const headers = call.entry.request.headers;
  const named = (name: string) => fieldName(name, markers);

  const authorization = headerValue(headers, "authorization");
  if (authorization) {
    const scheme = authorization.split(/\s+/)[0].toLowerCase();
    if (scheme === "basic") signals.push({ kind: "basic", detail: "Authorization header, Basic scheme" });
    else signals.push({ kind: "bearer", detail: `Authorization header, ${scheme === "bearer" ? "Bearer token" : "custom scheme"}` });
  }

  // The details below are shown and exported, so every captured name in them goes through fieldName:
  // a cookie name can hold a user name, as Cognito's do.
  const cookie = headerValue(headers, "cookie");
  if (cookie) {
    const names = cookie.split(";").filter((part) => part.includes("=")).map((part) => named(part.split("=")[0].trim()));
    signals.push({ kind: "cookie", detail: `Cookies sent: ${[...new Set(names)].join(", ")}` });
  }

  for (const header of headers) {
    const name = header.name.toLowerCase();
    if (CREDENTIAL_HEADERS.includes(name) || name.startsWith(":")) continue;
    if (CSRF_NAME.test(name)) signals.push({ kind: "csrf", detail: `CSRF token in header ${named(header.name)}` });
    // Judged by the header's name alone, so worded as a guess.
    else if (isSensitiveName(name) && !NOT_A_CREDENTIAL.test(name)) {
      signals.push({ kind: "api-key", detail: `Header ${named(header.name)} looks like a credential` });
    }
  }

  const fields = [
    ...[...call.url.searchParams.keys()].map((name) => ({ where: "query parameter", name })),
    ...(call.body.kind === "form" ? call.body.fields.map((f) => ({ where: "form field", name: f.name })) : []),
    ...(call.body.kind === "json" ? Object.keys(asRecord(call.body.value) ?? {}).map((name) => ({ where: "body field", name })) : []),
  ];
  const csrfFields = fields.filter((field) => CSRF_NAME.test(field.name)).map((field) => `${field.where} ${named(field.name)}`);
  for (const field of new Set(csrfFields)) signals.push({ kind: "csrf", detail: `CSRF token in ${field}` });

  // A header-token API has its credential in plain sight; nothing was stripped from it.
  if (sanitized && !signals.some((signal) => signal.kind === "api-key")) {
    signals.push({
      kind: "stripped",
      detail:
        "No Cookie or Authorization header in this capture, as in a sanitized export, which removes both. " +
        "The call probably needs a session cookie or an Authorization token.",
    });
  }

  // A key or session ID passed in the URL. Judged by name or token pattern, so worded as a guess,
  // and added last: a name such as sortKey must not hide the note above.
  const inQuery = [...call.url.searchParams].filter(([name, value]) => !CSRF_NAME.test(name) && isSecret(name, value));
  for (const name of new Set(inQuery.map(([name]) => named(name)))) {
    signals.push({ kind: "api-key", detail: `Query parameter ${name} looks like a credential` });
  }
  return signals;
}
