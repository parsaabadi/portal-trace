import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/explain/route";
import { analyze } from "@/lib/analyze";
import { ExplainRequest, Explanation, toCatalog } from "@/lib/catalog";
import { MARKER, bookingCapture } from "@/lib/testing";
import { ExplainClient, explain } from "./explain";

// The route builds its own OpenAI client, so its tests replace the SDK.
const modelCall = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({
  default: class {
    responses = { parse: modelCall };
  },
}));

const request: ExplainRequest = {
  workflow: "book an appointment",
  catalog: toCatalog(analyze(bookingCapture(), [MARKER])),
};

function fakeClient(output: Explanation | null) {
  const parse = vi.fn().mockResolvedValue({ output_parsed: output });
  return { client: { responses: { parse } } as unknown as ExplainClient, parse };
}

describe("explain", () => {
  it("sends the workflow and the catalog, and nothing else, to the model", async () => {
    const { client, parse } = fakeClient({ candidates: [], endpoints: [], integrationNotes: [] });
    await explain(client, request, "test-model");

    const sent = parse.mock.calls[0][0];
    expect(sent.model).toBe("test-model");
    expect(JSON.parse(sent.input)).toEqual(JSON.parse(JSON.stringify(request)));
    expect(sent.text.format.type).toBe("json_schema");
    expect(sent.text.format.strict).toBe(true);
    expect(sent.store).toBe(false);
  });

  it("drops endpoints the model invented and keeps at most three candidates and three notes", async () => {
    const candidate = (endpointId: string) => ({ endpointId, confidence: "high" as const, reasoning: "r" });
    const { client } = fakeClient({
      candidates: [candidate("e1"), candidate("e999"), candidate("e2"), candidate("e3"), candidate("e4")],
      endpoints: [
        { endpointId: "e1", name: "Create appointment", purpose: "p" },
        { endpointId: "made-up", name: "x", purpose: "p" },
      ],
      integrationNotes: ["a", "b", "c", "d"],
    });
    const explanation = await explain(client, request, "test-model");
    expect(explanation.candidates.map((c) => c.endpointId)).toEqual(["e1", "e2", "e3"]);
    expect(explanation.endpoints.map((e) => e.endpointId)).toEqual(["e1"]);
    expect(explanation.integrationNotes).toEqual(["a", "b", "c"]);
  });

  it("fails loudly when the model returns no structured output", async () => {
    await expect(explain(fakeClient(null).client, request, "test-model")).rejects.toThrow(/no structured output/);
  });
});

describe("POST /api/explain", () => {
  // The route reads its allowed hosts from the environment. The tests must not depend on the developer's.
  beforeEach(() => {
    vi.stubEnv("ALLOWED_HOSTS", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    modelCall.mockReset();
  });
  const post = (body: string, headers: Record<string, string> = { "Content-Type": "application/json" }) =>
    POST(
      new Request("http://localhost/api/explain", {
        method: "POST",
        body,
        headers: { "Content-Length": String(Buffer.byteLength(body)), ...headers },
      }),
    );
  const postChunked = (body: string) =>
    POST(new Request("http://localhost/api/explain", { method: "POST", body, headers: { "Content-Type": "application/json" } }));
  const empty: Explanation = { candidates: [], endpoints: [], integrationNotes: [] };

  it("answers 503 with a readable message when no API key is configured", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await post(JSON.stringify(request));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/OPENAI_API_KEY is not set/);
  });

  it("rejects malformed, mis-shaped and oversized bodies before calling the model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify({ workflow: "x", catalog: [] }))).status).toBe(400);
    expect((await post(JSON.stringify({ ...request, catalog: [{ ...request.catalog[0], extra: "x".repeat(10) }, "junk"] }))).status).toBe(400);
    expect((await post("x".repeat(300_001))).status).toBe(413);
    // The limit is in bytes: 150,001 two-byte characters are over it.
    expect((await post("é".repeat(150_001))).status).toBe(413);
    // A declared length over the limit is refused without reading the body, and so is a body that declares none.
    expect((await post("{}", { "Content-Type": "application/json", "Content-Length": "300001" })).status).toBe(413);
    expect((await postChunked(JSON.stringify(request))).status).toBe(411);
    expect(modelCall).not.toHaveBeenCalled();
  });

  it("forwards only the fields of the schema, and enforces its limits", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    modelCall.mockResolvedValue({ output_parsed: empty });
    const padded = { ...request, patient: "Jane Doe", catalog: request.catalog.map((e) => ({ ...e, example: "captured value" })) };
    expect((await post(JSON.stringify(padded))).status).toBe(200);
    expect(JSON.parse(modelCall.mock.calls[0][0].input)).toEqual(JSON.parse(JSON.stringify(request)));
    modelCall.mockClear();

    expect((await post(JSON.stringify({ ...request, workflow: "w".repeat(501) }))).status).toBe(400);
    expect((await post(JSON.stringify({ ...request, catalog: Array(41).fill(request.catalog[0]) }))).status).toBe(400);
    // A body longer than the length it declares is still measured.
    expect((await post("x".repeat(300_001), { "Content-Type": "application/json", "Content-Length": "10" })).status).toBe(413);
    // The limit itself is allowed: 300,000 bytes get as far as being parsed.
    expect((await post("x".repeat(300_000))).status).toBe(400);
    expect(modelCall).not.toHaveBeenCalled();
  });

  it("uses the model named in OPENAI_MODEL", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_MODEL", "another-model");
    modelCall.mockResolvedValue({ output_parsed: empty });
    expect((await post(JSON.stringify(request))).status).toBe(200);
    expect(modelCall.mock.calls[0][0].model).toBe("another-model");
  });

  it("accepts only application/json, which another site cannot send without a preflight", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    modelCall.mockResolvedValue({ output_parsed: empty });
    const body = JSON.stringify(request);
    expect((await post(body, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post(body, {})).status).toBe(415);
    expect(modelCall).not.toHaveBeenCalled();
    expect((await post(body, { "Content-Type": "application/json; charset=utf-8" })).status).toBe(200);
    expect((await post(body, { "Content-Type": "Application/JSON" })).status).toBe(200);
  });

  it("answers only to its own host names, so a rebound domain cannot post to it", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    modelCall.mockResolvedValue({ output_parsed: empty });
    const body = JSON.stringify(request);
    const from = (host: string) => post(body, { "Content-Type": "application/json", Host: host });

    expect((await from("evil.example:3000")).status).toBe(403);
    expect((await from("127.0.0.1.evil.example")).status).toBe(403);
    expect(modelCall).not.toHaveBeenCalled();
    for (const host of ["127.0.0.1:3000", "localhost:3000", "LOCALHOST", "[::1]:3000"]) expect((await from(host)).status).toBe(200);

    vi.stubEnv("ALLOWED_HOSTS", "trace.internal.example");
    expect((await from("trace.internal.example:8443")).status).toBe(200);
    expect((await from("127.0.0.1:3000")).status).toBe(403);
    // The whole name must match: a name that only ends with an allowed one is another host.
    expect((await from("eviltrace.internal.example")).status).toBe(403);

    // Names are compared without case, and spaces around the commas are ignored.
    vi.stubEnv("ALLOWED_HOSTS", "a.example, Trace.Internal.Example");
    expect((await from("trace.internal.example")).status).toBe(200);

    // A trailing comma must not allow a Host header that cannot be parsed, which reads as an empty name.
    vi.stubEnv("ALLOWED_HOSTS", "trace.internal.example, ");
    expect((await from("a b")).status).toBe(403);
    expect((await from("trace.internal.example")).status).toBe(200);
  });

  it("accepts the largest request the schema allows", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    modelCall.mockResolvedValue({ output_parsed: empty });
    const shape = "  field: string,\n".repeat(100).slice(0, 1500);
    const entry = {
      ...request.catalog[0],
      path: "/".padEnd(500, "a"),
      operation: "o".repeat(120),
      statuses: Array<number>(10).fill(200),
      query: shape,
      requestBody: shape,
      responseType: "t".repeat(100),
      response: shape,
    };
    const largest = { workflow: "w".repeat(500), catalog: Array.from({ length: 40 }, (_, i) => ({ ...entry, id: `e${i + 1}` })) };
    expect((await post(JSON.stringify(largest))).status).toBe(200);
  });

  it("returns the explanation, and answers 502 without logging the request when the model call fails", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    modelCall.mockResolvedValueOnce({ output_parsed: empty });
    const ok = await post(JSON.stringify(request));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual(empty);

    // The provider's message can quote what was sent. Neither the log nor the response repeats it.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const rejection = Object.assign(new Error(`Invalid input: ${request.workflow} /api/appointments`), { name: "BadRequestError", status: 400, code: "invalid_request" });
    modelCall.mockRejectedValueOnce(rejection);
    const failed = await post(JSON.stringify(request));
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: "The request to OpenAI failed." });
    expect(log.mock.calls).toEqual([["explain failed:", "BadRequestError, status 400, code invalid_request"]]);
  });
});
