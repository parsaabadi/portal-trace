import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/explain/route";
import { analyze } from "@/lib/analyze";
import { ExplainRequest, Explanation, toCatalog } from "@/lib/catalog";
import { MARKER, bookingCapture } from "@/lib/testing";
import { ExplainClient, explain } from "./explain";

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

  it("drops endpoints the model invented and keeps at most three candidates", async () => {
    const candidate = (endpointId: string) => ({ endpointId, confidence: "high" as const, reasoning: "r" });
    const { client } = fakeClient({
      candidates: [candidate("e1"), candidate("e999"), candidate("e2"), candidate("e3"), candidate("e4")],
      endpoints: [
        { endpointId: "e1", name: "Create appointment", purpose: "p" },
        { endpointId: "made-up", name: "x", purpose: "p" },
      ],
      integrationNotes: ["note"],
    });
    const explanation = await explain(client, request, "test-model");
    expect(explanation.candidates.map((c) => c.endpointId)).toEqual(["e1", "e2", "e3"]);
    expect(explanation.endpoints.map((e) => e.endpointId)).toEqual(["e1"]);
  });

  it("fails loudly when the model returns no structured output", async () => {
    await expect(explain(fakeClient(null).client, request, "test-model")).rejects.toThrow(/no structured output/);
  });
});

describe("POST /api/explain", () => {
  afterEach(() => vi.unstubAllEnvs());
  const post = (body: string) => POST(new Request("http://localhost/api/explain", { method: "POST", body }));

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
  });
});
