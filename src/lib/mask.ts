// Best-effort masking of credentials before anything is displayed. It works on
// names and well-known token patterns only; a secret stored under an innocent
// name, in an unusual format, is not caught. It errs towards masking too much:
// a field called "passenger" is masked, which costs a little clarity on screen.

export const MASK = "<REDACTED>";

const SENSITIVE_NAME =
  /authoriz|x-auth|^auth$|cookie|pass|pwd|token|csrf|xsrf|secret|key$|sessid|session|sid$|jwt|otp|saml|signature|credential|bearer/i;

const JWT = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const SECRET_VALUE = /^(Bearer|Basic|Negotiate)\s+\S+/i;

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name);
}

export function isSecret(name: string, value: string): boolean {
  return isSensitiveName(name) || SECRET_VALUE.test(value) || JWT.test(value);
}

export function maskValue(name: string, value: string): string {
  return isSecret(name, value) ? MASK : value;
}

export function maskFields(fields: { name: string; value: string }[]): { name: string; value: string }[] {
  return fields.map((field) => ({ name: field.name, value: maskValue(field.name, field.value) }));
}

/** Masks secrets inside a JSON value: everything beneath a sensitive key, and any token-like string. */
export function maskJson(value: unknown, name = "", beneathSensitiveKey = false): unknown {
  const sensitive = beneathSensitiveKey || isSensitiveName(name);
  if (Array.isArray(value)) return value.map((item) => maskJson(item, name, sensitive));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, maskJson(child, key, sensitive)]));
  }
  if (value === null) return null;
  if (sensitive) return MASK;
  return typeof value === "string" ? maskValue(name, value) : value;
}

export function maskUrl(url: URL): string {
  const masked = new URL(url);
  for (const [name, value] of [...masked.searchParams]) {
    if (isSecret(name, value)) masked.searchParams.set(name, MASK);
  }
  masked.pathname = masked.pathname
    .split("/")
    // A JWT as a path segment, or a path parameter such as ";jsessionid=…".
    .map((segment) => (JWT.test(segment) ? MASK : segment.replace(/;([^=;]+)=[^;]*/g, (pair, name) => (isSensitiveName(name) ? `;${name}=${MASK}` : pair))))
    .join("/");
  masked.username = "";
  masked.password = "";
  // The fragment is never sent to the server, and after an OAuth redirect it holds a token.
  masked.hash = "";
  // The URL class percent-encodes the mask's angle brackets; put them back so it reads the same everywhere.
  return masked.toString().replaceAll(encodeURIComponent(MASK), MASK);
}
