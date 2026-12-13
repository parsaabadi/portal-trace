import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { explainRequestSchema, toCatalog } from "./catalog";
import { parseHar } from "./har";
import { toMarkdown, title } from "./markdown";
import { toCurl, toFetch } from "./snippet";
import { MARKER, PATIENT_UUID, SECRETS, bookingCapture, entry, har, legacyCapture } from "./testing";

// Resolved from this file, so the tests do not depend on the directory they are run from.
const SAMPLES = new URL("../../public/samples/", import.meta.url);
const readSample = (name: string) => readFileSync(new URL(name, SAMPLES), "utf8");

describe("analyze: modern JSON portal", () => {
  const analysis = analyze(bookingCapture(), [MARKER]);
  const top = analysis.endpoints[0];

  it("ranks the call that sent the marker in a write request first", () => {
    expect(title(top)).toBe("POST /api/appointments");
    expect(top.id).toBe("e1");
    expect(top.markersInRequest).toEqual([MARKER]);
  });

  it("drops static files, preflights, plain page loads and third-party hosts", () => {
    expect(analysis.endpoints.map(title).sort()).toEqual([
      "GET /api/notifications",
      "GET /api/patients",
      "GET /api/patients/{id}",
      "POST /api/appointments",
      "POST /api/login",
    ]);
    expect(analysis.health.some((n) => n.message.includes("analytics.tracker.example"))).toBe(true);
  });

  it("without markers, still ranks writes above reads and later above earlier", () => {
    const unmarked = analyze(bookingCapture());
    expect(unmarked.endpoints.slice(0, 2).map(title)).toEqual(["POST /api/appointments", "POST /api/login"]);
  });

  it("describes the request by shape and format", () => {
    expect(top.requestBody?.shape).toEqual({
      kind: "object",
      fields: {
        patientUuid: { shape: { kind: "string", format: "uuid" } },
        start: { shape: { kind: "string", format: "date-time" } },
        reason: { shape: { kind: "string" } },
        notify: { shape: { kind: "boolean" } },
      },
    });
  });

  it("detects bearer, cookie and CSRF auth", () => {
    expect(top.auth.map((a) => a.kind).sort()).toEqual(["bearer", "cookie", "csrf"]);
    expect(top.auth.find((a) => a.kind === "cookie")?.detail).toBe("Cookies sent: PHPSESSID");
  });

  it("traces the patient ID, CSRF token and bearer token to the earliest response containing them", () => {
    const byUse = Object.fromEntries(top.prerequisites.map((p) => [p.usedIn, p.firstSeenIn]));
    expect(byUse["body patientUuid"]).toEqual({ method: "GET", path: "/api/patients" });
    expect(byUse["header X-CSRF-Token"]).toEqual({ method: "GET", path: "/booking/new" });
    expect(byUse["header Authorization"]).toEqual({ method: "POST", path: "/api/login" });
    expect(Object.keys(byUse)).not.toContain("body start");
    expect(Object.keys(byUse)).not.toContain("body reason");
  });
});

describe("privacy", () => {
  const analysis = analyze(bookingCapture(), [MARKER]);
  const secretValues = [...Object.values(SECRETS), SECRETS.cookie.split("=")[1]];

  it("never shows a credential on screen: examples, snippets and previews are masked", () => {
    const onScreen = JSON.stringify(analysis) + analysis.endpoints.map((e) => toCurl(e.example) + toFetch(e.example)).join();
    for (const secret of secretValues) expect(onScreen).not.toContain(secret);
    expect(toCurl(analysis.endpoints[0].example)).toContain("Cookie: <SESSION_COOKIE>");
  });

  it("sends no captured values to the LLM: no secrets, markers, IDs or user input", () => {
    const payload = JSON.stringify({ workflow: "book an appointment", catalog: toCatalog(analysis) });
    for (const value of [...secretValues, MARKER, PATIENT_UUID, "nurse.demo", "follow-up", "1980-04-12", "88213"]) {
      expect(payload).not.toContain(value);
    }
    expect(explainRequestSchema.safeParse(JSON.parse(payload)).success).toBe(true);
  });

  it("sends exactly this for an endpoint: its structure and two marker flags", () => {
    expect(toCatalog(analysis)[0]).toEqual({
      id: "e1",
      method: "POST",
      path: "/api/appointments",
      operation: undefined,
      kind: "api",
      calls: 1,
      statuses: [201],
      query: undefined,
      requestBody: "{\n  patientUuid: string<uuid>,\n  start: string<date-time>,\n  reason: string,\n  notify: boolean\n}",
      responseType: "application/json",
      response: "{\n  id: number,\n  status: string\n}",
      markerInRequest: true,
      markerInResponse: false,
    });
  });

  it("clips a shape that is too long to send", () => {
    const wide = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`field_${"x".repeat(i % 7)}_${i % 100}`, "v"]));
    const [sent] = toCatalog(analyze(har(entry("https://portal.clinic.example/api/wide", { method: "POST", json: wide }))));
    expect(sent.requestBody).toHaveLength(1500);
    expect(sent.requestBody?.endsWith("\n… (truncated)")).toBe(true);
  });

  it("exports no captured values in the Markdown report", () => {
    const report = toMarkdown(analysis, "book an appointment");
    for (const value of [...secretValues, MARKER, PATIENT_UUID, "nurse.demo", "follow-up", "2026-02-03"]) {
      expect(report).not.toContain(value);
    }
    expect(report).toContain('"patientUuid":"<uuid>"');
    // The report names where a traced value is used and where it was first seen, without any part of the value.
    expect(report).toContain("`body patientUuid`: first seen in `GET /api/patients`");
    expect(report).not.toContain(PATIENT_UUID.slice(0, 8));
  });

  it("replaces a marker that appears in a URL path", () => {
    const capture = har(entry(`https://portal.clinic.example/api/search/${MARKER}%20Patient/visits`));
    expect(analyze(capture, [MARKER]).endpoints[0].path).toBe("/api/search/{value}/visits");
  });

  it("finds a marker with a space when the path carries it with a plus sign", () => {
    const [endpoint] = analyze(har(entry("https://portal.clinic.example/api/search/John+Smith/visits")), ["John Smith"]).endpoints;
    expect(endpoint.path).toBe("/api/search/{value}/visits");
    expect(endpoint.markersInRequest).toEqual(["John Smith"]);
  });
});

describe("privacy: hostile or unusual captures", () => {
  const site = "https://portal.clinic.example";

  it("does not display a body it cannot parse, because it cannot mask it", () => {
    const soap = entry(`${site}/soap`, { method: "POST" });
    soap.request.postData = { mimeType: "text/xml", text: "<login><password>hunter2</password></login>" };
    const [endpoint] = analyze(har(soap)).endpoints;
    expect(toCurl(endpoint.example)).not.toContain("hunter2");
    expect(toCurl(endpoint.example)).toContain("characters of text/xml, not shown");
  });

  it("never previews a token-like value, whatever its header is called", () => {
    const capture = har(
      entry(`${site}/api/start`, { response: { ticket: "s3cr3t-ticket-value-123456" } }),
      entry(`${site}/api/next`, { requestHeaders: { "X-Thing": "Bearer s3cr3t-ticket-value-123456" } }),
    );
    const next = analyze(capture).endpoints.find((e) => e.path === "/api/next");
    expect(next?.prerequisites).toEqual([{ usedIn: "header X-Thing", preview: "<REDACTED>", firstSeenIn: { method: "GET", path: "/api/start" } }]);
  });

  it("keeps data out of the catalog when it hides in paths, operation fields and field names", () => {
    const capture = har(
      entry(`${site}/api/patients/by-ssn/123-45-6789/notes?action=123-45-6789`, {
        method: "POST",
        json: { op: "JaneDoe1980-02-03", byEmail: { "jane.doe@example.com": { seen: true, visit: PATIENT_UUID } } },
      }),
    );
    const payload = JSON.stringify(toCatalog(analyze(capture)));
    for (const value of ["123-45-6789", "JaneDoe", "jane.doe"]) expect(payload).not.toContain(value);
    const report = toMarkdown(analyze(capture), "x");
    expect(report).not.toMatch(/123-45-6789|JaneDoe|jane\.doe/);
    expect(report).toContain("`body byEmail.{key}.visit`: not in any earlier response");
  });

  it("does not send a marker as an operation name, or a content type that is not one", () => {
    const call = entry(`${site}/api/run`, { method: "POST", json: { action: MARKER }, responseType: "text/x\n## injected" });
    const analysis = analyze(har(call), [MARKER]);
    expect(JSON.stringify(toCatalog(analysis))).not.toMatch(/ZZTEST|injected/);
    expect(analysis.endpoints[0].response.contentType).toBe("unknown");
    expect(toMarkdown(analysis, "x")).toContain("### `POST /api/run`");
  });

  it("does not invent a session cookie for an API that authenticates with a header", () => {
    const [endpoint] = analyze(har(entry(`${site}/api/items`, { requestHeaders: { "X-Api-Key": "k-123456789" } }))).endpoints;
    expect(endpoint.auth.map((a) => a.kind)).toEqual(["api-key"]);
    expect(toCurl(endpoint.example)).not.toContain("Cookie");

    const idempotent = analyze(har(entry(`${site}/api/items`, { method: "POST", json: { a: 1 }, requestHeaders: { "Idempotency-Key": "9f1c2d3e4b5a" } })));
    expect(idempotent.endpoints[0].auth.map((a) => a.kind)).toEqual(["stripped"]);
  });

  it("does not send a marker used as a field name, or a query parameter written without a name", () => {
    const capture = har(entry(`${site}/lookup.php?smith&page=2`, { response: { byName: { [MARKER]: { id: 1 } } } }));
    const analysis = analyze(capture, [MARKER]);
    const leaving = JSON.stringify(toCatalog(analysis)) + toMarkdown(analysis, "wf");
    expect(leaving).not.toContain(MARKER);
    expect(leaving).not.toContain("smith");
    expect(leaving).toContain("page");
  });

  it("keeps data out of the names in the authentication details", () => {
    const cookie = "CognitoIdentityServiceProvider.4a1b.jane.doe@clinic.org.idToken=abc; PHPSESSID=1; [click](https://evil.example)=1";
    const [endpoint] = analyze(har(entry(`${site}/api/items`, { requestHeaders: { Cookie: cookie } }))).endpoints;
    expect(endpoint.auth.map((a) => a.detail)).toEqual(["Cookies sent: {key}, PHPSESSID"]);

    const requestHeaders = { Cookie: "zztestuser=1; sid=2", "X-ZZTEST-Token": "k" };
    const [marked] = analyze(har(entry(`${site}/api/items`, { requestHeaders })), [MARKER]).endpoints;
    expect(marked.auth.map((a) => a.detail)).toEqual(["Cookies sent: {key}, sid", "Header {key} looks like a credential"]);
  });

  it("reports a credential passed in the query string, next to the note that the capture has no credential headers", () => {
    const [endpoint] = analyze(har(entry(`${site}/api/patients?api_key=abcd1234efgh5678&q=x`))).endpoints;
    expect(endpoint.auth.map((a) => a.detail)).toEqual([
      "No Cookie or Authorization header in this capture, as in a sanitized export, which removes both. The call probably needs a session cookie or an Authorization token.",
      "Query parameter api_key looks like a credential",
    ]);
  });

  it("reports an overlong media type as unknown, so the route still accepts the request", () => {
    const analysis = analyze(har(entry(`${site}/api/items`, { responseType: `application/vnd.${"a".repeat(120)}+json`, response: {} })));
    expect(analysis.endpoints[0].response.contentType).toBe("unknown");
    expect(explainRequestSchema.safeParse({ workflow: "x", catalog: toCatalog(analysis) }).success).toBe(true);
  });

  it("keeps a header value in a template only when it is a media type or XMLHttpRequest", () => {
    const requestHeaders = { "X-Requested-With": "jane.doe", "Content-Type": "application/json; profile=mrn-AB12", Accept: "application/json" };
    const [endpoint] = analyze(har(entry(`${site}/api/items`, { method: "POST", json: { a: 1 }, requestHeaders }))).endpoints;
    expect(endpoint.template.headers).toEqual([
      { name: "X-Requested-With", value: "<value>" },
      { name: "Content-Type", value: "<value>" },
      { name: "Accept", value: "application/json" },
      { name: "Cookie", value: "<SESSION_COOKIE>" },
    ]);
  });
});

describe("values seen in earlier responses", () => {
  const site = "https://portal.clinic.example";
  const prerequisitesOf = (capture: ReturnType<typeof har>, path: string) =>
    analyze(capture).endpoints.find((e) => e.path === path)?.prerequisites.map((p) => `${p.usedIn} <- ${p.firstSeenIn?.path ?? "nowhere"}`);

  it("does not list values the user typed or the page generated", () => {
    const login = analyze(bookingCapture()).endpoints.find((e) => e.path === "/api/login");
    expect(login?.prerequisites).toEqual([]);

    const capture = har(
      entry(`${site}/api/save`, {
        method: "POST",
        requestHeaders: { "X-Request-Id": "3f2b8c1e-5d47-4a90-b6e1-9c0d2f7a8b35" },
        json: { otp: "83920175", note: "follow-up-2026" },
      }),
    );
    expect(prerequisitesOf(capture, "/api/save")).toEqual([]);
  });

  it("lists a record ID that no captured response supplied, without naming a source", () => {
    const capture = har(entry(`${site}/api/visits`, { method: "POST", json: { patient: PATIENT_UUID } }));
    expect(prerequisitesOf(capture, "/api/visits")).toEqual(["body patient <- nowhere"]);
  });

  it("matches whole tokens in earlier responses only", () => {
    const capture = har(
      entry(`${site}/api/list`, { response: { ids: [10432, 995511], ref: "A10777Z", word: "scheduled", code: "enc-48213-x" } }),
      entry(`${site}/api/use`, {
        method: "POST",
        json: { id: 10432, short: 9955, inside: "10777", word: "scheduled", code: "enc-48213-x", later: "tok-77120-q" },
      }),
      entry(`${site}/api/after`, { response: { issued: "tok-77120-q" } }),
    );
    // Not listed: a 4-digit number, digits inside a longer token, a plain word, a value that only appears later.
    expect(prerequisitesOf(capture, "/api/use")).toEqual(["body id <- /api/list", "body code <- /api/list"]);
  });

  it("masks the preview of a value beneath a sensitive key, and ignores responses from other sites", () => {
    const fromPortal = { Referer: `${site}/app` };
    const capture = har(
      entry("https://cdn.tracker.example/config", { requestHeaders: fromPortal, response: { session: "enc-48213-x" } }),
      entry(`${site}/api/start`, { requestHeaders: fromPortal, response: { ref: "tkt-12345678" } }),
      entry(`${site}/api/next`, { method: "POST", requestHeaders: fromPortal, json: { credentials: { ref: "tkt-12345678" }, code: "enc-48213-x" } }),
    );
    expect(analyze(capture).endpoints.find((e) => e.path === "/api/next")?.prerequisites).toEqual([
      { usedIn: "body credentials.ref", preview: "<REDACTED>", firstSeenIn: { method: "GET", path: "/api/start" } },
    ]);
  });

  it("finds a token whose slash PHP escaped in a JSON response", () => {
    const capture = har(
      entry(`${site}/api/session.php`, { responseType: "application/json", response: '{"csrf":"Kx9\\/abc+def12345=="}' }),
      entry(`${site}/api/save.php`, { method: "POST", requestHeaders: { "X-CSRF-Token": "Kx9/abc+def12345==" }, json: { note: "x" } }),
    );
    expect(prerequisitesOf(capture, "/api/save.php")).toEqual(["header X-CSRF-Token <- /api/session.php"]);
  });
});

describe("ranking", () => {
  const site = "https://portal.clinic.example";

  it("puts a marker in the request above a later write, and a marker in the response above a later read", () => {
    const capture = har(
      entry(`${site}/api/echo`, { response: { found: MARKER } }),
      entry(`${site}/api/search?q=${MARKER}`, { response: { results: [] } }),
      entry(`${site}/api/audit`, { method: "POST", json: { event: "viewed" } }),
      entry(`${site}/api/ping`, { response: { ok: true } }),
    );
    const analysis = analyze(capture, [MARKER]);
    expect(analysis.endpoints.map((e) => e.path)).toEqual(["/api/search", "/api/audit", "/api/echo", "/api/ping"]);
    expect(analysis.endpoints[2].markersInResponse).toEqual([MARKER]);
    expect(toCatalog(analysis).map((e) => [e.markerInRequest, e.markerInResponse])).toEqual([
      [true, false],
      [false, false],
      [false, true],
      [false, false],
    ]);
  });

  it("orders endpoints by their most recent call, not their first", () => {
    const capture = har(entry(`${site}/api/a`), entry(`${site}/api/b`), entry(`${site}/api/a`));
    expect(analyze(capture).endpoints.map((e) => e.path)).toEqual(["/api/a", "/api/b"]);
  });
});

describe("operations that share a URL", () => {
  const site = "https://portal.clinic.example";
  const titles = (...entries: Parameters<typeof har>) => analyze(har(...entries)).endpoints.map(title).sort();

  it("splits GraphQL, JSON-RPC and WebForms calls by their operation field", () => {
    const graphql = (operationName: string) => entry(`${site}/graphql`, { method: "POST", json: { operationName, query: "…" } });
    const rpc = (method: string) => entry(`${site}/rpc`, { method: "POST", json: { jsonrpc: "2.0", method, id: 1 } });
    const postBack = (target: string) => entry(`${site}/visit.aspx`, { method: "POST", type: "document", form: { __EVENTTARGET: target } });
    expect(titles(graphql("GetPatientV2"), graphql("SaveVisit"), rpc("visit.create"), postBack("ctl00$Main$btnSave"), postBack("ctl00$Main$btnDelete"))).toEqual([
      "POST /graphql [operationName=GetPatientV2]",
      "POST /graphql [operationName=SaveVisit]",
      "POST /rpc [method=visit.create]",
      "POST /visit.aspx [__EVENTTARGET=ctl00$Main$btnDelete]",
      "POST /visit.aspx [__EVENTTARGET=ctl00$Main$btnSave]",
    ]);
  });

  it("splits WebForms postbacks whose control IDs carry digits in several parts, and keeps their field names", () => {
    const postBack = (target: string) =>
      entry(`${site}/Patient.aspx`, { method: "POST", type: "document", form: { __EVENTTARGET: target, "ctl00$ContentPlaceHolder1$txtName": "x" } });
    const endpoints = analyze(har(postBack("ctl00$ContentPlaceHolder1$btnSave"), postBack("ctl00$ContentPlaceHolder1$btnDelete"))).endpoints;
    expect(endpoints.map(title).sort()).toEqual([
      "POST /Patient.aspx [__EVENTTARGET=ctl00$ContentPlaceHolder1$btnDelete]",
      "POST /Patient.aspx [__EVENTTARGET=ctl00$ContentPlaceHolder1$btnSave]",
    ]);
    expect(toFetch(endpoints[0].template)).toContain('body.append("ctl00$ContentPlaceHolder1$txtName", "<string>");');
    // A date or a record number under the same field is still data, not an operation.
    expect(analyze(har(postBack("visit$2026$0203"), postBack("visit$10432"))).endpoints.map(title)).toEqual(["POST /Patient.aspx"]);
  });
});

describe("templates", () => {
  const site = "https://portal.clinic.example";

  it("keep every field of a wide form, and no field name that was data", () => {
    const form = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`field_${String.fromCharCode(97 + (i % 26))}${Math.floor(i / 26)}`, "x"]));
    const [endpoint] = analyze(har(entry(`${site}/save.php?10432=on&mode=edit`, { method: "POST", type: "document", form }))).endpoints;
    expect(endpoint.template.body).toMatchObject({ kind: "form" });
    expect(endpoint.template.body.kind === "form" && endpoint.template.body.fields).toHaveLength(80);
    expect(endpoint.template.url).toBe(`${site}/save.php?mode=<string>`);
  });

  it("use placeholders for credentials too, in JSON and form bodies alike", () => {
    const json = analyze(har(entry(`${site}/api/login`, { method: "POST", json: { password: SECRETS.password } }))).endpoints[0];
    const form = analyze(har(entry(`${site}/login.php`, { method: "POST", type: "document", form: { password: SECRETS.password } }))).endpoints[0];
    expect(toCurl(json.template)).toContain('{"password":"<string>"}');
    expect(toCurl(form.template)).toContain("'password=<string>'");
  });
});

describe("analyze: endpoint details", () => {
  it("describes the body from a call that had one, and sorts statuses numerically", () => {
    const url = "https://portal.clinic.example/api/items";
    const capture = har(
      entry(url, { method: "POST", json: { name: "a" }, status: 201 }),
      entry(url, { method: "POST", status: 1000 }),
      entry(url, { method: "POST", status: 400 }),
    );
    const [endpoint] = analyze(capture).endpoints;
    expect(endpoint.statuses).toEqual([201, 400, 1000]);
    expect(endpoint.requestBody?.shape).toEqual({ kind: "object", fields: { name: { shape: { kind: "string" } } } });
  });

  it("builds the example from the last call that succeeded, not from a later rejected one", () => {
    const url = "https://portal.clinic.example/api/appointments";
    const capture = har(
      entry("https://portal.clinic.example/api/patients", { response: { uuid: PATIENT_UUID } }),
      entry(url, { method: "POST", json: { patientUuid: PATIENT_UUID, reason: "check-up" }, status: 201, response: { id: 7 } }),
      entry(url, { method: "POST", json: {}, status: 403, response: { error: "Invalid CSRF token" } }),
    );
    const [endpoint] = analyze(capture).endpoints;
    expect(endpoint.example.body).toEqual({ kind: "json", value: { patientUuid: PATIENT_UUID, reason: "check-up" } });
    expect(endpoint.prerequisites.map((p) => p.usedIn)).toEqual(["body patientUuid"]);
    expect(endpoint.response.shape).toEqual({ kind: "object", fields: { id: { shape: { kind: "number" } } } });
    expect(endpoint.requestBody?.shape).toEqual(
      { kind: "object", fields: { patientUuid: { shape: { kind: "string", format: "uuid" } }, reason: { shape: { kind: "string" } } } },
    );

    const [rejected] = analyze(har(entry(url, { method: "POST", json: { reason: "check-up" }, status: 422 }))).endpoints;
    expect(rejected.example.body).toEqual({ kind: "json", value: { reason: "check-up" } });
  });

  it("counts a redirect as success, and shows the most recent successful call", () => {
    const post = (status: number, title: string) =>
      entry("https://portal.clinic.example/save.php", { method: "POST", type: "document", status, form: { title } });
    const [endpoint] = analyze(har(post(302, "first"), post(302, "second"), post(500, "rejected"))).endpoints;
    expect(endpoint.example.body).toMatchObject({ kind: "form", fields: [{ name: "title", value: "second" }] });
  });
});

describe("analyze: legacy form portal", () => {
  const analysis = analyze(legacyCapture(), [MARKER]);

  it("splits operations that share a URL by their discriminator field", () => {
    expect(analysis.endpoints.map(title)).toEqual([
      "POST /interface/main/calendar/add_edit_event.php [form_action=save]",
      "POST /interface/main/calendar/add_edit_event.php [form_action=delete]",
      "GET /interface/main/calendar/add_edit_event.php",
    ]);
  });

  it("keeps the operation name but no other value in the template and the catalog", () => {
    const save = analysis.endpoints[0];
    const template = toCurl(save.template);
    expect(template).toContain("--data-urlencode 'form_action=save'");
    expect(template).toContain("--data-urlencode 'form_date=<date MM/DD/YYYY>'");
    expect(template).not.toContain("10432");
    expect(toCatalog(analysis)[0].operation).toBe("form_action=save");
  });

  it("infers a cookie session from a sanitized capture", () => {
    expect(analysis.endpoints[0].auth.map((a) => a.kind)).toEqual(["stripped"]);
    expect(analysis.health.some((n) => n.message.includes("probably a sanitized export"))).toBe(true);
  });
});

describe("capture health", () => {
  const messages = (...args: Parameters<typeof analyze>) => analyze(...args).health.map((n) => `${n.level}: ${n.message}`);

  it("reports an empty capture and a capture with only static files as errors", () => {
    expect(messages(har())[0]).toMatch(/^error: The capture is empty/);
    expect(messages(har(entry("https://a.example/app.js", { type: "script" })))[0]).toMatch(/^error: No API calls in this capture/);
  });

  it("warns when a marker is missing, too short, or nothing was written", () => {
    const capture = har(entry("https://a.example/api/items", { response: { items: [] } }));
    const notes = messages(capture, ["NOPE-123", "ab"]);
    expect(notes.some((n) => n.includes("“NOPE-123” is not in any request"))).toBe(true);
    expect(notes.some((n) => n.includes("“ab” is too short"))).toBe(true);
    expect(notes.some((n) => n.startsWith("info: No write requests"))).toBe(true);
  });

  it("counts the calls that did not succeed", () => {
    const capture = har(entry("https://a.example/api/a", { status: 500 }), entry("https://a.example/api/b", { status: 0 }), entry("https://a.example/api/c", { response: {} }));
    expect(messages(capture)).toContain("info: 2 calls did not succeed (cancelled, or status 400 and above).");
  });

  it("warns when response bodies are missing", () => {
    const capture = har(entry("https://a.example/api/items", { method: "POST", json: {} }));
    expect(messages(capture).some((n) => n.startsWith("warning: 1 of 1 successful call has no response body"))).toBe(true);
  });

  it("counts missing bodies against the calls that should have one, not against redirects", () => {
    // A form portal as Chrome exports it after several page loads: the posts redirect, and the two API calls lost their bodies.
    const site = "https://portal.clinic.example";
    const post = (action: string) => entry(`${site}/legacy/appointment.php`, { method: "POST", type: "document", status: 302, form: { form_action: action } });
    const capture = har(post("save"), post("delete"), post("save"), entry(`${site}/api/patients?q=a`), entry(`${site}/api/appointments`, { method: "POST", status: 201, json: {} }));
    expect(messages(capture).some((n) => n.startsWith("warning: 2 of 2 successful calls have no response body"))).toBe(true);

    const complete = har(post("save"), post("delete"), entry(`${site}/api/patients?q=a`, { response: { results: [] } }));
    expect(messages(complete).some((n) => n.includes("no response body"))).toBe(false);
  });
});

describe("bundled samples", () => {
  const samples = readdirSync(SAMPLES).filter((name) => name.endsWith(".har"));

  it("are the five that the start screen offers", () => {
    expect(samples.sort()).toEqual([
      "demo-portal-chrome.har",
      "demo-portal-safari.har",
      "openmrs-patient-search.har",
      "synthetic-booking.har",
      "synthetic-legacy.har",
    ]);
  });

  it.each(samples)("%s parses, yields endpoints, and its catalog is accepted by the API route", (name) => {
    const analysis = analyze(parseHar(readSample(name)), [MARKER]);
    expect(analysis.endpoints.length).toBeGreaterThan(0);
    expect(analysis.health.filter((note) => note.level === "error")).toEqual([]);
    expect(explainRequestSchema.safeParse({ workflow: "x", catalog: toCatalog(analysis) }).success).toBe(true);
  });
});

// Exported by hand from Safari's Web Inspector while using scripts/demo-portal.mjs, with the
// session cookie and CSRF token replaced. Safari writes no resource types, kept one response
// body, and recorded each redirected form post as a GET to the page it redirected to.
describe("Safari export of the demo portal", () => {
  const analysis = analyze(parseHar(readSample("demo-portal-safari.har")), [MARKER]);
  const find = (name: string) => analysis.endpoints.find((endpoint) => title(endpoint) === name);
  const fieldNames = (name: string) => {
    const shape = find(name)?.requestBody?.shape;
    return shape?.kind === "object" ? Object.keys(shape.fields) : [];
  };

  it("finds the JSON booking, its auth and the patient search", () => {
    const booking = find("POST /api/appointments");
    expect(booking?.markersInRequest).toEqual([MARKER]);
    expect(booking?.auth.map((a) => a.detail)).toEqual(["Cookies sent: portal_session", "CSRF token in header X-CSRF-Token"]);
    expect(toCurl(booking!.template)).toContain(`--data-raw '{"patientUuid":"<uuid>","date":"<date YYYY-MM-DD>","reason":"<string>"}'`);
    expect(find("GET /api/patients")?.kind).toBe("api");
  });

  it("keeps the legacy save and delete, with their fields and without an address", () => {
    const save = find("POST → /schedule [form_action=save]");
    const remove = find("POST → /schedule [form_action=delete]");
    expect(save?.kind).toBe("form");
    expect(save?.redirected).toEqual({ postedFrom: "/schedule" });
    expect(save?.markersInRequest).toEqual([MARKER]);
    expect(fieldNames("POST → /schedule [form_action=save]")).toEqual(["csrf_token", "form_action", "form_pid", "form_date", "form_reason"]);
    expect(remove?.redirected).toEqual({ postedFrom: "/schedule" });
    expect(fieldNames("POST → /schedule [form_action=delete]")).toEqual(["csrf_token", "form_action", "form_id"]);

    // The capture does not hold the address the form was posted to, so the code must not offer the redirect target as if it were.
    for (const request of [save!.example, save!.template, remove!.template]) {
      expect(toCurl(request)).toContain("curl --globoff -X POST '<FORM_ACTION_URL>'");
      expect(toFetch(request)).toContain('fetch("<FORM_ACTION_URL>"');
    }
    expect(toMarkdown(analysis, "wf")).toContain("The address it was sent to is not in the capture. It is probably the action of a form on `/schedule`.");
  });

  it("says what the capture lacks", () => {
    const notes = analysis.health.map((note) => `${note.level}: ${note.message}`);
    expect(notes.some((note) => note.startsWith("warning: 2 requests were recorded under the address they redirected to, as Safari does"))).toBe(true);
    expect(notes.some((note) => note.startsWith("warning: 3 of 4 successful calls have no response body"))).toBe(true);
    expect(notes.some((note) => note.startsWith("info: This HAR has no Chrome resource types"))).toBe(true);
  });

  it("keeps the session cookie and CSRF token out of everything shown, exported or sent", () => {
    const shown = analysis.endpoints.map((e) => toCurl(e.example) + toFetch(e.example) + toCurl(e.template) + JSON.stringify([e.prerequisites, e.auth]));
    const leaving = [...shown, toMarkdown(analysis, "wf"), JSON.stringify(toCatalog(analysis))].join("\n");
    expect(leaving).not.toContain("00000000-0000-4000-8000-000000000000");
    expect(leaving).not.toContain("0123456789abcdef0123456789abcdef");
    expect(JSON.stringify(toCatalog(analysis))).not.toContain(MARKER);
  });
});

// Written by Chrome's own DevTools exporter ("Export HAR (sanitized)"), which a script opened and clicked
// while it drove scripts/demo-portal.mjs. Nobody exported it by hand. The CSRF token is replaced.
// Chrome left its form parameters percent-encoded, recorded each form post under its own address,
// and kept a response body for the last page only.
describe("Chrome DevTools export of the demo portal", () => {
  const capture = parseHar(readSample("demo-portal-chrome.har"));
  const analysis = analyze(capture, ["ZZTEST visit"]);
  const find = (name: string) => analysis.endpoints.find((endpoint) => title(endpoint) === name);

  it("lists the five calls, with each form post under the address it was sent to", () => {
    expect(analysis.endpoints.map(title).sort()).toEqual([
      "GET /api/patients",
      "POST /api/appointments",
      "POST /legacy/appointment.php [form_action=delete]",
      "POST /legacy/appointment.php [form_action=save]",
      "POST /login",
    ]);
    expect(analysis.endpoints.every((endpoint) => !endpoint.redirected)).toBe(true);
  });

  it("reads the form fields as typed, so a marker with a space is found", () => {
    const save = find("POST /legacy/appointment.php [form_action=save]");
    expect(save?.markersInRequest).toEqual(["ZZTEST visit"]);
    expect(analysis.endpoints[0]).toBe(save);
    expect(toCurl(save!.example)).toContain("--data-urlencode 'form_reason=ZZTEST visit / new & review'");
    expect(toCurl(save!.template)).toContain("--data-urlencode 'form_date=<date YYYY-MM-DD>'");
  });

  it("reports the stripped credentials and the missing response bodies", () => {
    const booking = find("POST /api/appointments");
    expect(booking?.auth.map((a) => a.detail)).toEqual([
      "CSRF token in header X-CSRF-Token",
      "No Cookie or Authorization header in this capture, as in a sanitized export, which removes both. The call probably needs a session cookie or an Authorization token.",
    ]);
    // The search response is not in the file, so the patient ID cannot be traced to it.
    expect(booking?.prerequisites.map((p) => [p.usedIn, p.firstSeenIn])).toEqual([["body patientUuid", undefined]]);
    const notes = analysis.health.map((note) => `${note.level}: ${note.message}`);
    expect(notes.some((note) => note.startsWith("warning: 2 of 2 successful calls have no response body"))).toBe(true);
    expect(notes.some((note) => note.startsWith("info: No Cookie or Authorization headers"))).toBe(true);
  });

  it("keeps the CSRF token and the password out of everything shown, exported or sent", () => {
    const shown = analysis.endpoints.map((e) => toCurl(e.example) + toFetch(e.example) + toCurl(e.template) + JSON.stringify([e.prerequisites, e.auth]));
    const leaving = [...shown, toMarkdown(analysis, "wf"), JSON.stringify(toCatalog(analysis))].join("\n");
    expect(leaving).not.toContain("0123456789abcdef0123456789abcdef");
    expect(leaving).not.toContain("password=demo");
    expect(JSON.stringify(toCatalog(analysis))).not.toContain("ZZTEST");
  });
});

describe("a request recorded under the address it redirected to", () => {
  const site = "https://portal.clinic.example";
  // No resource type, as in a Safari export.
  const folded = entry(`${site}/visits`, { type: "", form: { action: "save", note: "x" }, response: "<html></html>", requestHeaders: { Referer: `${site}/visits/new` } });

  it("is a POST whose address is unknown, and is kept apart from real calls to the page it redirected to", () => {
    const real = entry(`${site}/visits`, { type: "", method: "POST", form: { action: "save", note: "y" }, response: "<html></html>" });
    const endpoints = analyze(har(folded, real)).endpoints;
    expect(endpoints.map(title).sort()).toEqual(["POST /visits [action=save]", "POST → /visits [action=save]"]);
    expect(endpoints.find((e) => e.redirected)?.redirected).toEqual({ postedFrom: "/visits/new" });
  });

  it("leaves an ordinary page request with query parameters alone, also when it carries an empty body", () => {
    const page = entry(`${site}/visits?patient=10432`, { type: "", response: "<html></html>" });
    const withEmptyBody = { ...page, request: { ...page.request, postData: { mimeType: "application/x-www-form-urlencoded", text: "" } } };
    for (const capture of [har(page), har(withEmptyBody)]) {
      const [endpoint] = analyze(capture).endpoints;
      expect(endpoint.method).toBe("GET");
      expect(endpoint.redirected).toBeUndefined();
    }
  });
});

describe("report with a match", () => {
  const site = "https://portal.clinic.example";
  const analysis = analyze(bookingCapture(), [MARKER]);
  const explanation = {
    candidates: [
      { endpointId: "e1", confidence: "medium" as const, reasoning: "Sends the booking." },
      { endpointId: "e2", confidence: "high" as const, reasoning: "Looks the patient up first." },
    ],
    endpoints: [{ endpointId: "e1", name: "Book appointment", purpose: "Creates the appointment." }],
    integrationNotes: ["The booking needs the CSRF token."],
  };

  it("names the likely calls, any doubt, the endpoint descriptions and the notes", () => {
    const report = toMarkdown(analysis, "book an appointment", explanation);
    expect(report).toContain("## Most likely calls\n\n- `POST /api/appointments` (medium confidence): Sends the booking.\n- `GET /api/patients`: Looks the patient up first.\n");
    expect(report).toContain("## Integration notes\n\n- The booking needs the CSRF token.\n");
    expect(report).toContain("### `POST /api/appointments`\n\n**Book appointment.** Creates the appointment.\n");
    expect(toMarkdown(analysis, "wf", { ...explanation, candidates: explanation.candidates.slice(0, 1) })).toContain("## Most likely call\n");
  });

  it("keeps the model's text from forming a heading, a link, an image, HTML or a code span", () => {
    const hostile = "Fine.\n\n# Heading [link](https://evil.example) ![pixel](https://evil.example/p.png) <img src=x> `code`";
    const report = toMarkdown(analysis, "wf", {
      candidates: [{ endpointId: "e1", confidence: "high", reasoning: hostile }],
      endpoints: [{ endpointId: "e1", name: hostile, purpose: hostile }],
      integrationNotes: [hostile],
    });
    const escaped = "Fine. # Heading \\[link\\](https://evil.example) !\\[pixel\\](https://evil.example/p.png) \\<img src=x\\> \\`code\\`";
    expect(report).toContain(`- \`POST /api/appointments\`: ${escaped}\n`);
    expect(report).toContain(`**${escaped}.** ${escaped}\n`);
    expect(report).toContain(`## Integration notes\n\n- ${escaped}\n`);
    expect(report).not.toMatch(/^# Heading/m);
  });

  it("says so when nothing matched, and when only the first 40 endpoints were considered", () => {
    const nothing = toMarkdown(analysis, "wf", { candidates: [], endpoints: [], integrationNotes: ["Nothing in the capture uploads a file."] });
    expect(nothing).toContain("## No matching call found\n\n## Integration notes\n\n- Nothing in the capture uploads a file.\n");
    expect(nothing).not.toContain("Chosen from the first");

    const letters = "abcdefghijklmnopqrstuvwxyz";
    const many = analyze(har(...Array.from({ length: 45 }, (_, i) => entry(`${site}/api/${letters[i % 26]}${letters[Math.floor(i / 26)]}`))));
    expect(toCatalog(many)).toHaveLength(40);
    expect(toMarkdown(many, "wf", explanation)).toContain("Chosen from the first 40 of 45 endpoints in the list.");
  });
});
