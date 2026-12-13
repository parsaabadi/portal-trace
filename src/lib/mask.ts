// Best-effort masking of credentials before anything is displayed. It works on
// names and well-known token patterns only; a secret stored under an innocent
// name, in an unusual format, is not caught.

export const MASK = "<REDACTED>";

const SENSITIVE_NAME =
  /authorization|cookie|passw|pwd|token|csrf|xsrf|secret|api[-_]?key|session[-_]?id|jwt|signature|credential|bearer/i;

const SECRET_VALUE = /^(Bearer|Basic|Negotiate)\s+\S+|^eyJ[\w-]+\.[\w-]+\.[\w-]*$/i;

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name);
}

export function maskValue(name: string, value: string): string {
  return isSensitiveName(name) || SECRET_VALUE.test(value) ? MASK : value;
}

export function maskFields<T extends { name: string; value: string }>(fields: T[]): T[] {
  return fields.map((field) => ({ ...field, value: maskValue(field.name, field.value) }));
}

/** Masks secrets anywhere inside a JSON value, by key name or by value pattern. */
export function maskJson(value: unknown, name = ""): unknown {
  if (typeof value === "string") return maskValue(name, value);
  if (Array.isArray(value)) return value.map((item) => maskJson(item, name));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) =>
        isSensitiveName(key) && child !== null && typeof child !== "object"
          ? [key, MASK]
          : [key, maskJson(child, key)],
      ),
    );
  }
  return value;
}

export function maskUrl(url: URL): string {
  const masked = new URL(url);
  for (const [name, value] of [...masked.searchParams]) {
    if (maskValue(name, value) === MASK) masked.searchParams.set(name, MASK);
  }
  masked.username = "";
  masked.password = "";
  return masked.toString().replaceAll(encodeURIComponent(MASK), MASK);
}
