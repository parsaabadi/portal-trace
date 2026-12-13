import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { explainRequestSchema, toCatalog } from "./catalog";
import { toMarkdown, title } from "./markdown";
import { toCurl, toFetch } from "./snippet";
import { MARKER, PATIENT_UUID, SECRETS, bookingCapture, entry, har, legacyCapture } from "./testing";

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
    expect(top.auth.find((a) => a.kind === "cookie")?.detail).toBe("Session cookies: PHPSESSID");
  });

  it("traces the patient ID and CSRF token to the responses that issued them", () => {
    const byUse = Object.fromEntries(top.prerequisites.map((p) => [p.usedIn, p.source]));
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

  it("exports no captured values in the Markdown report", () => {
    const report = toMarkdown(analysis, "book an appointment");
    for (const value of [...secretValues, MARKER, PATIENT_UUID, "nurse.demo", "follow-up", "2026-02-03"]) {
      expect(report).not.toContain(value);
    }
    expect(report).toContain('"patientUuid":"<uuid>"');
  });

  it("replaces a marker that appears in a URL path", () => {
    const capture = har(entry(`https://portal.clinic.example/api/search/${MARKER}%20Patient/visits`));
    expect(analyze(capture, [MARKER]).endpoints[0].path).toBe("/api/search/{value}/visits");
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
    expect(next?.prerequisites).toEqual([{ usedIn: "header X-Thing", preview: "<REDACTED>", source: { method: "GET", path: "/api/start" } }]);
  });

  it("keeps data out of the catalog when it hides in paths, operation fields and field names", () => {
    const capture = har(
      entry(`${site}/api/patients/by-ssn/123-45-6789/notes?action=123-45-6789`, {
        method: "POST",
        json: { op: "JaneDoe1980-02-03", byEmail: { "jane.doe@example.com": { seen: true } } },
      }),
    );
    const payload = JSON.stringify(toCatalog(analyze(capture)));
    for (const value of ["123-45-6789", "JaneDoe", "jane.doe"]) expect(payload).not.toContain(value);
    expect(toMarkdown(analyze(capture), "x")).not.toMatch(/123-45-6789|JaneDoe|jane\.doe/);
  });

  it("does not invent a session cookie for an API that authenticates with a header", () => {
    const [endpoint] = analyze(har(entry(`${site}/api/items`, { requestHeaders: { "X-Api-Key": "k-123456789" } }))).endpoints;
    expect(endpoint.auth.map((a) => a.kind)).toEqual(["api-key"]);
    expect(toCurl(endpoint.example)).not.toContain("Cookie");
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
    expect(analysis.health.some((n) => n.message.startsWith("Sanitized export"))).toBe(true);
  });
});

describe("capture health", () => {
  const messages = (...args: Parameters<typeof analyze>) => analyze(...args).health.map((n) => `${n.level}: ${n.message}`);

  it("reports an empty capture and a capture with only static files as errors", () => {
    expect(messages(har())[0]).toMatch(/^error: The capture is empty/);
    expect(messages(har(entry("https://a.example/app.js", { type: "script" })))[0]).toMatch(/^error: No API calls found/);
  });

  it("warns when a marker is missing, too short, or nothing was written", () => {
    const capture = har(entry("https://a.example/api/items", { response: { items: [] } }));
    const notes = messages(capture, ["NOPE-123", "ab"]);
    expect(notes.some((n) => n.includes("“NOPE-123” does not appear"))).toBe(true);
    expect(notes.some((n) => n.includes("“ab” is too short"))).toBe(true);
    expect(notes.some((n) => n.includes("No write requests"))).toBe(true);
  });

  it("warns when response bodies are missing", () => {
    const capture = har(entry("https://a.example/api/items", { method: "POST", json: {} }));
    expect(messages(capture).some((n) => n.includes("have no response body"))).toBe(true);
  });
});
