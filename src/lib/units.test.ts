import { describe, expect, it } from "vitest";
import { templatePath } from "./endpoints";
import { isSameSite, selectApiCalls } from "./filter";
import { HarParseError, parseHar, parseRequestBody, responseText } from "./har";
import { MASK, maskJson, maskUrl, maskValue } from "./mask";
import { formatShape, inferShape, mergeShapes } from "./shape";
import { isBrowserHeader, toCurl, toFetch } from "./snippet";
import { entry, har } from "./testing";

describe("parseHar", () => {
  it("rejects input that is not JSON or not a HAR, with a readable message", () => {
    expect(() => parseHar("<html>")).toThrow(HarParseError);
    expect(() => parseHar('{"log":{}}')).toThrow(/no log.entries/);
    expect(() => parseHar("null")).toThrow(HarParseError);
  });

  it("skips malformed entries and tolerates missing header lists", () => {
    const text = JSON.stringify({
      log: { entries: [null, { request: {} }, { request: { method: "GET", url: "https://a.example/x" }, response: { status: "200" } }] },
    });
    const { entries } = parseHar(text).log;
    expect(entries).toHaveLength(1);
    expect(entries[0].request.headers).toEqual([]);
    expect(entries[0].response.status).toBe(200);
  });

  it("decodes base64 response bodies as UTF-8", () => {
    const e = entry("https://a.example/x");
    e.response.content = { mimeType: "application/json", text: btoa(String.fromCharCode(...new TextEncoder().encode('{"name":"Zoë"}'))), encoding: "base64" };
    expect(responseText(e)).toBe('{"name":"Zoë"}');
  });

  it("parses JSON, URL-encoded and multipart request bodies", () => {
    expect(parseRequestBody(entry("https://a.example", { json: { a: 1 } }))).toEqual({ kind: "json", value: { a: 1 } });
    expect(parseRequestBody(entry("https://a.example", { form: { a: "1 2" } }))).toEqual({ kind: "form", fields: [{ name: "a", value: "1 2" }] });

    const multipart = entry("https://a.example");
    multipart.request.postData = { mimeType: "multipart/form-data; boundary=x", params: [{ name: "file", value: "(binary)" }] };
    expect(parseRequestBody(multipart)).toEqual({ kind: "form", fields: [{ name: "file", value: "(binary)" }] });
  });
});

describe("selectApiCalls", () => {
  it("classifies calls from a non-Chrome HAR by content type", () => {
    const withoutType = (url: string, options: Parameters<typeof entry>[1] = {}) => ({ ...entry(url, options), _resourceType: undefined });
    const { calls } = selectApiCalls(
      har(
        withoutType("https://a.example/api/items", { response: { items: [] } }),
        withoutType("https://a.example/logo.png", { responseType: "image/png" }),
        withoutType("https://a.example/bundle", { responseType: "text/javascript" }),
        withoutType("https://a.example/save.php", { method: "POST", form: { a: "1" }, response: "<html></html>" }),
        withoutType("https://a.example/home", { response: "<html></html>" }),
      ),
    );
    expect(calls.map((c) => `${c.kind} ${c.url.pathname}`)).toEqual(["api /api/items", "form /save.php"]);
  });

  it("ignores non-HTTP URLs", () => {
    expect(selectApiCalls(har(entry("data:text/plain,hi"), entry("chrome-extension://abc/x.js"))).calls).toEqual([]);
  });

  it("treats subdomains of one site as the same site, but not other sites or IPs", () => {
    expect(isSameSite("api.portal.com", "app.portal.com")).toBe(true);
    expect(isSameSite("tracker.com", "portal.com")).toBe(false);
    expect(isSameSite("10.0.0.6", "10.0.0.5")).toBe(false);
    expect(isSameSite("localhost", "localhost")).toBe(true);
  });
});

describe("templatePath", () => {
  it("replaces numeric, UUID and long hex segments, and nothing else", () => {
    expect(templatePath("/api/v1/patients/10432/visits")).toBe("/api/v1/patients/{id}/visits");
    expect(templatePath("/patient/7b0f3a52-9c1e-4d7a-8f21-3e5a6c9d0b14")).toBe("/patient/{id}");
    expect(templatePath("/files/0123456789abcdef0123")).toBe("/files/{id}");
    expect(templatePath("/api/v2/add_edit_event.php")).toBe("/api/v2/add_edit_event.php");
  });
});

describe("shapes", () => {
  it("merges samples: optional fields, nullable values, conflicting types", () => {
    const merged = mergeShapes(inferShape({ id: 1, tag: "a", note: null, v: 1 }), inferShape({ id: 2, note: "hi", v: "x" }));
    expect(formatShape(merged)).toBe("{\n  id: number,\n  tag?: string,\n  note: string | null,\n  v: unknown\n}");
  });

  it("merges array items and keeps a format only when every sample has it", () => {
    expect(formatShape(inferShape(["2026-01-01", "2026-01-02"]))).toBe("string<date YYYY-MM-DD>[]");
    expect(formatShape(inferShape(["2026-01-01", "soon"]))).toBe("string[]");
    expect(formatShape(inferShape([]))).toBe("unknown[]");
  });

  it("stops at a fixed depth instead of recursing without bound", () => {
    let deep: unknown = "leaf";
    for (let i = 0; i < 50; i++) deep = { child: deep };
    expect(() => formatShape(inferShape(deep))).not.toThrow();
  });
});

describe("masking", () => {
  it("masks by field name and by token pattern", () => {
    expect(maskValue("password", "abc")).toBe(MASK);
    expect(maskValue("clearPass", "abc")).toBe(MASK); // OpenEMR's login field
    expect(maskValue("X-CSRF-Token", "abc")).toBe(MASK);
    expect(maskValue("note", "Bearer abc.def")).toBe(MASK);
    expect(maskValue("note", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig")).toBe(MASK);
    expect(maskValue("patientName", "Ada")).toBe("Ada");
  });

  it("masks nested JSON, including non-string secrets", () => {
    expect(maskJson({ user: { apiKey: 12345, name: "Ada" }, tokens: ["a", "b"] })).toEqual({
      user: { apiKey: MASK, name: "Ada" },
      tokens: [MASK, MASK],
    });
  });

  it("masks query parameters and URL credentials", () => {
    expect(maskUrl(new URL("https://user:pw@a.example/x?access_token=abc&q=flu"))).toBe(`https://a.example/x?access_token=${MASK}&q=flu`);
  });
});

describe("snippets", () => {
  it("drops headers the browser adds on its own, but keeps a specific Accept", () => {
    const kept = (name: string, value: string) => !isBrowserHeader({ name, value });
    expect(kept("User-Agent", "Chrome")).toBe(false);
    expect(kept("sec-ch-ua", "x")).toBe(false);
    expect(kept("Accept", "text/html,application/xml;q=0.9,*/*;q=0.8")).toBe(false);
    expect(kept("Accept", "application/json")).toBe(true);
    expect(kept("Disable-WWW-Authenticate", "true")).toBe(true);
  });

  it("quotes shell arguments safely", () => {
    const curl = toCurl({ method: "POST", url: "https://a.example/x", headers: [], body: { kind: "text", text: "it's; rm -rf /" } });
    expect(curl).toContain(`--data-raw 'it'\\''s; rm -rf /'`);
  });

  it("builds multipart bodies with FormData and leaves Content-Type to the client", () => {
    const request = {
      method: "POST",
      url: "https://a.example/upload",
      headers: [{ name: "Content-Type", value: "multipart/form-data; boundary=x" }],
      body: { kind: "form" as const, fields: [{ name: "title", value: 'a "b"' }], multipart: true },
    };
    expect(toCurl(request)).toBe(`curl -X POST 'https://a.example/upload' \\\n  -F 'title=a "b"'`);
    expect(toFetch(request)).toContain('const body = new FormData();\nbody.append("title", "a \\"b\\"");');
    expect(toFetch(request)).not.toContain("boundary");
  });
});
