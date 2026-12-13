import OpenAI from "openai";
import { explainRequestSchema } from "@/lib/catalog";
import { DEFAULT_MODEL, explain } from "@/server/explain";

// The largest request the schema accepts is about 230 kB: 40 endpoints with three 1,500-character shapes each.
const MAX_BODY_BYTES = 300_000;

const TOO_LARGE = "The request is too large.";

const LOCAL_HOSTS = "localhost,127.0.0.1,[::1]";

// Stateless: nothing from the request is stored or logged.
export async function POST(request: Request): Promise<Response> {
  // DNS rebinding: a hostile page can point its own domain at 127.0.0.1 and then post here as
  // same-origin. Its requests still name that domain in Host, so only the names this server
  // is meant to answer to are accepted.
  // An empty entry, as a trailing comma leaves, would match a Host header that cannot be parsed.
  const allowedHosts = (process.env.ALLOWED_HOSTS || LOCAL_HOSTS).split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!allowedHosts.includes(hostname(request))) {
    return error(403, "This server does not answer to that host name. Set ALLOWED_HOSTS to allow it.");
  }

  // Another site can make a browser POST text/plain here, but JSON needs a CORS
  // preflight, which this route does not answer. That keeps other pages from spending the API key.
  if (mediaType(request) !== "application/json") {
    return error(415, "The request must be sent as application/json.");
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return error(503, "OPENAI_API_KEY is not set on the server.");
  }

  // The declared length is checked before reading, so a body without one is not read at all.
  const declared = request.headers.get("content-length");
  if (declared === null) return error(411, "The request needs a Content-Length.");
  if (Number(declared) > MAX_BODY_BYTES) return error(413, TOO_LARGE);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return error(413, TOO_LARGE);

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return error(400, "The request body is not valid JSON.");
  }
  const parsed = explainRequestSchema.safeParse(json);
  if (!parsed.success) return error(400, "The request does not match the expected format.");

  try {
    const client = new OpenAI({ apiKey, timeout: 60_000, maxRetries: 1 });
    const explanation = await explain(client, parsed.data, process.env.OPENAI_MODEL || DEFAULT_MODEL);
    return Response.json(explanation);
  } catch (cause) {
    console.error("explain failed:", failure(cause));
    return error(502, "The request to OpenAI failed.");
  }
}

/** What went wrong, for the server log. The provider's message can quote the request, so it is left out. */
function failure(cause: unknown): string {
  const { name, status, code } = (cause ?? {}) as { name?: unknown; status?: unknown; code?: unknown };
  const parts = [typeof name === "string" ? name : "Error"];
  if (typeof status === "number") parts.push(`status ${status}`);
  if (typeof code === "string") parts.push(`code ${code}`);
  return parts.join(", ");
}

/** The host name the client addressed, without the port. */
function hostname(request: Request): string {
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return URL.canParse(`http://${host}`) ? new URL(`http://${host}`).hostname : "";
}

function mediaType(request: Request): string | undefined {
  return request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
}

function error(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}
