import OpenAI from "openai";
import { explainRequestSchema } from "@/lib/catalog";
import { DEFAULT_MODEL, explain } from "@/server/explain";

const MAX_BODY_BYTES = 300_000;

// Stateless: nothing from the request is stored or logged.
export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return error(503, "AI ranking is off: OPENAI_API_KEY is not set on the server.");
  }

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return error(413, "The endpoint catalog is too large.");

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return error(400, "The request body is not valid JSON.");
  }
  const parsed = explainRequestSchema.safeParse(json);
  if (!parsed.success) return error(400, "The request does not match the expected catalog format.");

  try {
    const client = new OpenAI({ apiKey, timeout: 60_000, maxRetries: 1 });
    const explanation = await explain(client, parsed.data, process.env.OPENAI_MODEL || DEFAULT_MODEL);
    return Response.json(explanation);
  } catch (cause) {
    console.error("explain failed:", cause instanceof Error ? cause.message : cause);
    return error(502, "The AI request failed. Results below use the built-in ranking.");
  }
}

function error(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}
