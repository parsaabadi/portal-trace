// A Shape describes the structure of captured data without any of its values:
// field names, types and string formats. It is what the tool shows, exports
// and sends to the LLM in place of the data itself.

export type Shape =
  | { kind: "null" }
  | { kind: "boolean"; nullable?: boolean }
  | { kind: "number"; nullable?: boolean }
  | { kind: "string"; format?: string; nullable?: boolean }
  | { kind: "array"; items?: Shape; nullable?: boolean }
  | { kind: "object"; fields: Record<string, Field>; nullable?: boolean }
  | { kind: "mixed" };

export interface Field {
  shape: Shape;
  /** True when some samples had the field and others did not. */
  optional?: boolean;
}

const MAX_DEPTH = 6;
const MAX_ARRAY_SAMPLES = 20;
const MAX_FORMAT_LENGTH = 100;

/** Shown in place of a field name that looks like data rather than a name. */
export const DATA_KEY = "{key}";

// A field name is kept only if it looks like one. Maps keyed by data
// ({"jane@example.com": {...}}, {"10432": {...}}) would otherwise leak their
// keys as "structure". Up to two digits are allowed, as in "address2".
// A name that contains a marker is something the user typed, so it is data too.
export function fieldName(name: string, markers: string[] = []): string {
  const looksLikeName = /^[A-Za-z_$][\w$.:\-[\]]{0,63}$/.test(name) && hasFewDigits(name);
  return looksLikeName && !mentionsMarker(name, markers) ? name : DATA_KEY;
}

/**
 * At most two digits, the rule that tells a name from data. ASP.NET WebForms joins control IDs
 * with "$" ("ctl00$ContentPlaceHolder1$btnSave"), so each part is counted on its own.
 */
export function hasFewDigits(name: string): boolean {
  return name.split("$").every((part) => (part.match(/\d/g) ?? []).length <= 2);
}

export function mentionsMarker(text: string, markers: string[]): boolean {
  const lower = text.toLowerCase();
  return markers.some((marker) => lower.includes(marker.toLowerCase()));
}

// Field names come from the capture, so they can be "__proto__" or
// "constructor". A prototype-less object treats those as ordinary keys.
function emptyFields(): Record<string, Field> {
  return Object.create(null);
}

function addField(fields: Record<string, Field>, name: string, shape: Shape): void {
  const existing = fields[name];
  fields[name] = existing ? { ...existing, shape: mergeShapes(existing.shape, shape) } : { shape };
}

export function inferShape(value: unknown, markers: string[] = [], depth = 0): Shape {
  if (value === null || value === undefined) return { kind: "null" };
  if (typeof value === "boolean") return { kind: "boolean" };
  if (typeof value === "number") return { kind: "number" };
  if (typeof value === "string") return stringShape(value);
  if (depth >= MAX_DEPTH) return { kind: "mixed" };

  if (Array.isArray(value)) {
    return { kind: "array", items: mergeAll(value.slice(0, MAX_ARRAY_SAMPLES).map((item) => inferShape(item, markers, depth + 1))) };
  }

  const fields = emptyFields();
  for (const [name, fieldValue] of Object.entries(value)) {
    addField(fields, fieldName(name, markers), inferShape(fieldValue, markers, depth + 1));
  }
  return { kind: "object", fields };
}

function stringShape(value: string): Shape {
  const format = detectFormat(value);
  return format ? { kind: "string", format } : { kind: "string" };
}

/** Shape of a flat list of fields, such as a query string or a form body. */
export function fieldsShape(fields: { name: string; value: string }[], markers: string[] = []): Shape {
  const shape = { kind: "object" as const, fields: emptyFields() };
  for (const { name, value } of fields) addField(shape.fields, fieldName(name, markers), stringShape(value));
  return shape;
}

const FORMATS: [string, RegExp][] = [
  ["uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  ["date-time", /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/],
  ["date YYYY-MM-DD", /^\d{4}-\d{2}-\d{2}$/],
  ["date MM/DD/YYYY", /^\d{1,2}\/\d{1,2}\/\d{4}$/],
  ["time", /^\d{1,2}:\d{2}(:\d{2})?( ?[AP]M)?$/i],
  ["email", /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/],
  ["url", /^https?:\/\/\S+$/i],
  ["numeric", /^-?\d+(\.\d+)?$/],
];

export function detectFormat(value: string): string | undefined {
  if (value.length > MAX_FORMAT_LENGTH) return undefined;
  return FORMATS.find(([, pattern]) => pattern.test(value))?.[0];
}

/** One shape for several samples of the same thing; undefined when there are none. */
export function mergeAll(shapes: Shape[]): Shape | undefined {
  return shapes.length > 0 ? shapes.reduce(mergeShapes) : undefined;
}

export function mergeShapes(a: Shape, b: Shape): Shape {
  if (a.kind === "mixed" || b.kind === "mixed") return { kind: "mixed" };
  if (a.kind === "null") return b.kind === "null" ? b : { ...b, nullable: true };
  if (b.kind === "null") return { ...a, nullable: true };
  if (a.kind !== b.kind) return { kind: "mixed" };

  const nullable = a.nullable || b.nullable ? { nullable: true } : {};
  if (a.kind === "string" && b.kind === "string") {
    return { kind: "string", ...(a.format === b.format && a.format ? { format: a.format } : {}), ...nullable };
  }
  if (a.kind === "array" && b.kind === "array") {
    const items = a.items && b.items ? mergeShapes(a.items, b.items) : (a.items ?? b.items);
    return { kind: "array", items, ...nullable };
  }
  if (a.kind === "object" && b.kind === "object") {
    const fields = emptyFields();
    for (const name of new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])) {
      const left = a.fields[name];
      const right = b.fields[name];
      fields[name] =
        left && right
          ? { shape: mergeShapes(left.shape, right.shape), ...(left.optional || right.optional ? { optional: true } : {}) }
          : { shape: (left ?? right).shape, optional: true };
    }
    return { kind: "object", fields, ...nullable };
  }
  return { ...a, ...nullable };
}

/** Renders a shape as TypeScript-like text, e.g. `{ id: string<uuid>, tags?: string[] }`. */
export function formatShape(shape: Shape, indent = 0): string {
  const suffix = "nullable" in shape && shape.nullable ? " | null" : "";
  switch (shape.kind) {
    case "null":
      return "null";
    case "mixed":
      return "unknown";
    case "boolean":
    case "number":
      return shape.kind + suffix;
    case "string":
      return (shape.format ? `string<${shape.format}>` : "string") + suffix;
    case "array": {
      const items = shape.items ? formatShape(shape.items, indent) : "unknown";
      return `${items.includes(" | ") ? `(${items})` : items}[]${suffix}`;
    }
    case "object": {
      const names = Object.keys(shape.fields);
      if (names.length === 0) return `{}${suffix}`;
      const pad = "  ".repeat(indent + 1);
      const lines = names.map((name) => {
        const field = shape.fields[name];
        const key = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
        return `${pad}${key}${field.optional ? "?" : ""}: ${formatShape(field.shape, indent + 1)}`;
      });
      return `{\n${lines.join(",\n")}\n${"  ".repeat(indent)}}${suffix}`;
    }
  }
}

/** A JSON-ready value with the same structure as the shape, with placeholders for data. */
export function placeholderFor(shape: Shape): unknown {
  switch (shape.kind) {
    case "null":
    case "mixed":
      return null;
    case "boolean":
      return false;
    case "number":
      return 0;
    case "string":
      return `<${shape.format ?? "string"}>`;
    case "array":
      return shape.items ? [placeholderFor(shape.items)] : [];
    case "object":
      return Object.fromEntries(
        Object.entries(shape.fields).map(([name, field]) => [name, placeholderFor(field.shape)]),
      );
  }
}
