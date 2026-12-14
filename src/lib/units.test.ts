import { describe, expect, it } from "vitest";
import { templatePath } from "./endpoints";
import { isSameSite, selectApiCalls } from "./filter";
import { HarParseError, parseHar, parseRequestBody, responseText } from "./har";
import { MASK, maskJson, maskUrl, maskValue } from "./mask";
import { detectFormat, fieldName, fieldsShape, formatShape, inferShape, mergeShapes } from "./shape";
import { isBrowserHeader, toCurl, toFetch } from "./snippet";
import { entry, har } from "./testing";

describe("parseHar", () => {
  it("rejects input that is not JSON or not a HAR, with a readable message", () => {
    expect(() => parseHar("<html>")).toThrow(HarParseError);
    expect(() => parseHar('{"log":{}}')).toThrow(/no log.entries/);
    expect(() => parseHar("null")).toThrow(HarParseError);
  });

  it("coerces wrongly typed fields instead of failing later", () => {
    const hostile = {
      request: { method: "POST", url: "https://a.example/x", headers: "nope", postData: { mimeType: 5, text: 123, params: [{ name: 7 }] } },
      response: { status: 200.7, headers: [{ name: "X-Ok", value: 1 }, { name: "Bad\nName", value: "x" }], content: { mimeType: {}, text: [] } },
    };
    const [e] = parseHar(JSON.stringify({ log: { entries: [hostile] } })).log.entries;
    expect(e.request.postData).toEqual({ mimeType: undefined, text: undefined, params: [] });
    expect(e.response).toEqual({ status: 200, headers: [{ name: "X-Ok", value: "1" }], content: { mimeType: undefined, text: undefined, encoding: undefined } });
  });

  it("drops entries whose method could not be a real HTTP method", () => {
    const bad = { request: { method: "GET; touch /tmp/pwned #", url: "https://a.example/x" }, response: {} };
    expect(parseHar(JSON.stringify({ log: { entries: [bad] } })).log.entries).toEqual([]);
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

  it("accepts a byte-order mark, and records an impossible status as 0", () => {
    const entries = [{ request: { method: "GET", url: "https://a.example/x" }, response: { status: "1e400" } }];
    expect(parseHar("\uFEFF" + JSON.stringify({ log: { entries } })).log.entries[0].response.status).toBe(0);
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

    // Chrome exports multipart bodies as raw text, without params.
    multipart.request.postData = {
      mimeType: "multipart/form-data; boundary=----B",
      text: '------B\r\nContent-Disposition: form-data; name="password"\r\n\r\nhunter2\r\n------B\r\nContent-Disposition: form-data; name="scan"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF\r\n------B--\r\n',
    };
    expect(parseRequestBody(multipart)).toEqual({
      kind: "form",
      fields: [{ name: "password", value: "hunter2" }, { name: "scan", value: "(file)" }],
    });
  });

  it("reads a URL-encoded body from its text, because Chrome writes params still percent-encoded", () => {
    const mimeType = "application/x-www-form-urlencoded";
    const text = "ctl00%24Main%24txtName=Jane+Doe&form_date=02%2F03%2F2026&tags%5B%5D=a";
    const fields = [{ name: "ctl00$Main$txtName", value: "Jane Doe" }, { name: "form_date", value: "02/03/2026" }, { name: "tags[]", value: "a" }];
    const asSent = text.split("&").map((pair) => ({ name: pair.split("=")[0], value: pair.split("=")[1] }));
    const post = entry("https://a.example/save.php", { method: "POST" });

    // Chrome DevTools: params as sent. Playwright and Firefox: params decoded. Both carry the text.
    for (const params of [asSent, fields]) {
      post.request.postData = { mimeType, text, params };
      expect(parseRequestBody(post)).toEqual({ kind: "form", fields });
    }
    // Without the text, the params are all there is.
    post.request.postData = { mimeType, params: fields };
    expect(parseRequestBody(post)).toEqual({ kind: "form", fields });
  });

  it("treats an empty or blank body as no body", () => {
    const request = entry("https://a.example/list");
    for (const postData of [{ mimeType: "application/x-www-form-urlencoded", text: "" }, { mimeType: "", text: "  \n" }, { mimeType: "application/json", text: "" }]) {
      request.request.postData = postData;
      expect(parseRequestBody(request)).toEqual({ kind: "none" });
    }
  });

  it("recognizes a URL-encoded body sent without a content type, and refuses absurdly deep JSON", () => {
    const untyped = entry("https://a.example");
    untyped.request.postData = { text: "username=bob&password=hunter2" };
    expect(parseRequestBody(untyped)).toEqual({ kind: "form", fields: [{ name: "username", value: "bob" }, { name: "password", value: "hunter2" }] });

    const deep = entry("https://a.example");
    deep.request.postData = { mimeType: "application/json", text: "[".repeat(3000) + "]".repeat(3000) };
    expect(parseRequestBody(deep).kind).toBe("text");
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

  it("ignores WebSocket handshakes and proxy tunnels in a HAR without resource types", () => {
    const untyped = (url: string, options: Parameters<typeof entry>[1] = {}) => ({ ...entry(url, options), _resourceType: undefined });
    const { calls } = selectApiCalls(
      har(untyped("https://a.example/socket", { status: 101 }), untyped("https://a.example/", { method: "CONNECT" }), untyped("https://a.example/api/items")),
    );
    expect(calls.map((c) => c.url.pathname)).toEqual(["/api/items"]);
  });

  it("ignores non-HTTP URLs", () => {
    expect(selectApiCalls(har(entry("data:text/plain,hi"), entry("chrome-extension://abc/x.js"))).calls).toEqual([]);
  });

  it("finds the portal by Referer even when third-party calls outnumber its own", () => {
    const fromPortal = { requestHeaders: { Referer: "https://portal.example/app" } };
    const { siteHost, calls } = selectApiCalls(
      har(
        entry("https://portal.example/api/save", { method: "POST", ...fromPortal }),
        entry("https://o1.ingest.sentry.io/envelope", { method: "POST", ...fromPortal }),
        entry("https://o1.ingest.sentry.io/envelope", { method: "POST", ...fromPortal }),
        entry("https://o1.ingest.sentry.io/envelope", { method: "POST", ...fromPortal }),
      ),
    );
    expect(siteHost).toBe("portal.example");
    expect(calls).toHaveLength(1);
  });

  it("uses the most-called host when the page's API is on another domain", () => {
    const fromPortal = { requestHeaders: { Referer: "https://app.clinicportal.example/" } };
    const { siteHost, calls, hiddenHosts } = selectApiCalls(
      har(
        entry("https://api.ehrvendor.example/v1/patients", fromPortal),
        entry("https://api.ehrvendor.example/v1/visits", { method: "POST", ...fromPortal }),
        entry("https://stats.tracker.example/collect", { method: "POST", ...fromPortal }),
      ),
    );
    expect(siteHost).toBe("api.ehrvendor.example");
    expect(calls).toHaveLength(2);
    expect(hiddenHosts).toEqual([{ host: "stats.tracker.example", calls: 1 }]);
  });

  it("treats subdomains of one site as the same site, but not other sites or IPs", () => {
    expect(isSameSite("api.portal.com", "app.portal.com")).toBe(true);
    expect(isSameSite("tracker.com", "portal.com")).toBe(false);
    expect(isSameSite("10.0.0.6", "10.0.0.5")).toBe(false);
    // Two addresses that end alike are still two hosts.
    expect(isSameSite("10.0.0.6", "10.1.0.6")).toBe(false);
    expect(isSameSite("localhost", "localhost")).toBe(true);
  });
});

describe("templatePath", () => {
  it("replaces numeric, UUID and long hex segments, and nothing else", () => {
    expect(templatePath("/api/v1/patients/10432/visits")).toBe("/api/v1/patients/{id}/visits");
    expect(templatePath("/patient/7b0f3a52-9c1e-4d7a-8f21-3e5a6c9d0b14")).toBe("/patient/{id}");
    expect(templatePath("/files/0123456789abcdef0123")).toBe("/files/{id}");
    expect(templatePath("/api/v2/add_edit_event.php")).toBe("/api/v2/add_edit_event.php");
    expect(templatePath("/ws/fhir2/R4/Location")).toBe("/ws/fhir2/R4/Location");
  });

  it("replaces segments that look like data: e-mail, encoded text, anything with three digits", () => {
    expect(templatePath("/patients/by-ssn/123-45-6789/notes")).toBe("/patients/by-ssn/{value}/notes");
    expect(templatePath("/patients/jane.doe@example.com")).toBe("/patients/{value}");
    expect(templatePath("/search/Smith%20John")).toBe("/search/{value}");
    expect(templatePath("/wards/b204/beds")).toBe("/wards/{value}/beds");
  });

  it("drops path parameters such as a session ID", () => {
    expect(templatePath("/app/login.do;jsessionid=0A1B2C3D4E5F")).toBe("/app/login.do");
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

  it("replaces field names that look like data, and survives prototype-like names", () => {
    const shape = inferShape({ byEmail: { "jane@example.com": { n: 1 }, "bob@example.com": { n: 2 } }, "10432": true, constructor: "x", __proto__: null });
    expect(formatShape(shape)).toBe("{\n  \"{key}\": boolean,\n  byEmail: {\n    \"{key}\": {\n      n: number\n    }\n  },\n  constructor: string\n}");
    expect(() => mergeShapes(fieldsShape([{ name: "constructor", value: "1" }]), fieldsShape([{ name: "toString", value: "2" }]))).not.toThrow();
  });

  it("keeps field names that only look unusual: FHIR modifiers, bracket syntax, WebForms control IDs", () => {
    const names = ["_include:iterate", "patient[name]", "tags[]", "address.line1", "ctl00$ContentPlaceHolder1$txtName"];
    const shape = fieldsShape(names.map((name) => ({ name, value: "x" })));
    expect(shape.kind === "object" && Object.keys(shape.fields)).toEqual(names);
    expect(formatShape(fieldsShape([{ name: "JaneDoe1980-02-03", value: "x" }, { name: "visit$10432", value: "x" }]))).toBe('{\n  "{key}": string\n}');
  });

  it("draws the line between a name and data at three digits, a space, or 65 characters", () => {
    expect(fieldName("room10")).toBe("room10");
    expect(fieldName("$filter")).toBe("$filter");
    expect(fieldName("a".repeat(64))).toBe("a".repeat(64));
    for (const data of ["room101", "Jane Doe", "a".repeat(65)]) expect(fieldName(data), data).toBe("{key}");
  });

  it("detects formats on short strings only", () => {
    expect(detectFormat("1".repeat(100))).toBe("numeric");
    expect(detectFormat("1".repeat(101))).toBeUndefined();
  });

  it("describes six levels of nesting and nothing below", () => {
    let deep: unknown = "leaf";
    for (let i = 0; i < 50; i++) deep = { child: deep };
    const text = formatShape(inferShape(deep));
    expect(text.match(/child/g)).toHaveLength(6);
    expect(text).toContain("child: unknown");
  });

  it("parenthesizes nullable array items", () => {
    expect(formatShape(inferShape(["a", null]))).toBe("(string | null)[]");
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
    expect(maskJson({ password: { value: "x", hint: null }, credentials: { pin: 1234 } })).toEqual({
      password: { value: MASK, hint: null },
      credentials: { pin: MASK },
    });
  });

  it("covers common credential names without masking ordinary clinical fields", () => {
    const credentials = ["Authorization", "X-Auth", "auth", "bearer", "jwt", "X-Signature", "cookie", "pwd", "_csrf", "_xsrf"];
    const sessions = ["PHPSESSID", "sessid_v2", "X-Session", "sid", "otp", "SAMLResponse", "access_key", "apiKey", "client_secret"];
    for (const name of [...credentials, ...sessions]) {
      expect(maskValue(name, "v"), name).toBe(MASK);
    }
    for (const name of ["author", "assessment", "zipCode", "Disable-WWW-Authenticate", "keyword", "resident"]) {
      expect(maskValue(name, "v"), name).toBe("v");
    }
  });

  it("masks query parameters and URL credentials", () => {
    expect(maskUrl(new URL("https://user:pw@a.example/x?access_token=abc&q=flu"))).toBe(`https://a.example/x?access_token=${MASK}&q=flu`);
    // A token is masked by its pattern when the parameter's name says nothing.
    expect(maskUrl(new URL("https://a.example/x?t=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"))).toBe(`https://a.example/x?t=${MASK}`);
    expect(maskUrl(new URL("https://a.example/verify/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig/done"))).toBe(`https://a.example/verify/${MASK}/done`);
    expect(maskUrl(new URL("https://a.example/app/login.do;jsessionid=0A1B2C3D4E5F?x=1"))).toBe(`https://a.example/app/login.do;jsessionid=${MASK}?x=1`);
    expect(maskUrl(new URL("https://a.example/callback#access_token=abc123"))).toBe("https://a.example/callback");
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

  it("quotes the URL, every header and every form field", () => {
    const curl = toCurl({
      method: "POST",
      url: "https://a.example/it's/x",
      headers: [{ name: "X-Note", value: "a'; touch /tmp/pwned #" }],
      body: { kind: "form", fields: [{ name: "note", value: "v'; touch /tmp/pwned #" }], multipart: false },
    });
    expect(curl).toContain(`'https://a.example/it'\\''s/x'`);
    expect(curl).toContain(`-H 'X-Note: a'\\''; touch /tmp/pwned #'`);
    expect(curl).toContain(`--data-urlencode 'note=v'\\''; touch /tmp/pwned #'`);
  });

  it("quotes multipart fields and JSON bodies too", () => {
    const send = (body: Parameters<typeof toCurl>[0]["body"]) => toCurl({ method: "POST", url: "https://a.example/x", headers: [], body });
    const multipart = send({ kind: "form", fields: [{ name: "note", value: "v'; touch /tmp/pwned #" }], multipart: true });
    expect(multipart).toContain(`--form-string 'note=v'\\''; touch /tmp/pwned #'`);
    expect(send({ kind: "json", value: { note: "it's; touch /tmp/pwned #" } })).toContain(`--data-raw '{"note":"it'\\''s; touch /tmp/pwned #"}'`);
  });

  it("removes control characters, which a terminal takes as key presses", () => {
    const interrupt = "\x03";
    const curl = toCurl({
      method: "POST",
      url: `https://a.example/x${interrupt}`,
      headers: [{ name: "X-Note", value: `a${interrupt}b` }],
      body: { kind: "form", fields: [{ name: "note", value: `x${interrupt}touch pwned\n` }], multipart: false },
    });
    expect(curl).not.toContain(interrupt);
    expect(curl).toContain("--data-urlencode 'note=xtouch pwned\n'");

    const entries = [{ request: { method: "GET", url: "https://a.example/x", headers: [{ name: "X-Note", value: `a${interrupt}\x1b[2Jb` }] }, response: { status: 200 } }];
    expect(parseHar(JSON.stringify({ log: { entries } })).log.entries[0].request.headers[0].value).toBe("a [2Jb");
  });

  it("removes every control character, each time it occurs", () => {
    const text = "a\x00b\x03c\x03d\rE\x0bF\x0cG\x1b[2Jh\x7fi";
    expect(toCurl({ method: "POST", url: "https://a.example/x", headers: [], body: { kind: "text", text } })).toContain("--data-raw 'abcdEFG[2Jhi'");

    // A header value is one line, so line breaks go as well.
    const entries = [{ request: { method: "GET", url: "https://a.example/x", headers: [{ name: "X-Note", value: "a\x00b\nc\rd\x7fe" }] }, response: { status: 200 } }];
    expect(parseHar(JSON.stringify({ log: { entries } })).log.entries[0].request.headers[0].value).toBe("a b c d e");
  });

  it("encodes form field names for curl, which encodes only the values", () => {
    const fields = [{ name: "first name", value: "a b" }, { name: "q&a", value: "1" }, { name: "tags[]", value: "x" }];
    const curl = toCurl({ method: "POST", url: "https://a.example/x", headers: [], body: { kind: "form", fields, multipart: false } });
    expect(curl).toContain("--data-urlencode 'first%20name=a b'");
    expect(curl).toContain("--data-urlencode 'q%26a=1'");
    expect(curl).toContain("--data-urlencode 'tags%5B%5D=x'");
  });

  it("names the JSON content type when the capture did not record the header", () => {
    const request = { method: "POST", url: "https://a.example/x", headers: [], body: { kind: "json" as const, value: { a: 1 } } };
    expect(toCurl(request)).toContain("-H 'Content-Type: application/json'");
    expect(toFetch(request)).toContain('"Content-Type": "application/json"');

    const recorded = { ...request, headers: [{ name: "content-type", value: "application/vnd.api+json" }] };
    expect(toCurl(recorded)).not.toContain("Content-Type: application/json");
  });

  it("stops curl from expanding braces and brackets in the URL, omits -X for GET and uses -I for HEAD", () => {
    const request = { method: "GET", url: "https://a.example/patients/{id}?filter[status]=open", headers: [], body: { kind: "none" as const } };
    expect(toCurl(request)).toBe("curl --globoff 'https://a.example/patients/{id}?filter[status]=open'");
    expect(toCurl({ ...request, method: "HEAD", url: "https://a.example/x" })).toBe("curl --globoff -I 'https://a.example/x'");
  });

  it("sends the session cookie from the browser instead of setting a Cookie header in fetch code", () => {
    const request = {
      method: "GET",
      url: "https://a.example/x",
      headers: [{ name: "Cookie", value: "<SESSION_COOKIE>" }, { name: "Accept", value: "application/json" }],
      body: { kind: "none" as const },
    };
    expect(toFetch(request)).toContain('credentials: "include"');
    expect(toFetch(request)).not.toContain("Cookie");
    expect(toCurl(request)).toContain("-H 'Cookie: <SESSION_COOKIE>'");
  });

  it("builds multipart bodies with FormData and leaves Content-Type to the client", () => {
    const request = {
      method: "POST",
      url: "https://a.example/upload",
      headers: [{ name: "Content-Type", value: "multipart/form-data; boundary=x" }],
      body: { kind: "form" as const, fields: [{ name: "title", value: 'a "b"' }], multipart: true },
    };
    expect(toCurl(request)).toBe(`curl --globoff -X POST 'https://a.example/upload' \\\n  --form-string 'title=a "b"'`);
    expect(toFetch(request)).toContain('const body = new FormData();\nbody.append("title", "a \\"b\\"");');
    expect(toFetch(request)).not.toContain("boundary");
  });
});
