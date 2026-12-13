import { z } from "zod";
import { Analysis } from "./analyze";
import { formatShape } from "./shape";

// The catalog is the only thing derived from a capture that leaves the browser:
// one entry per endpoint, describing its structure. Paths and field names are
// sent as captured unless they look like data, and the operation name is a
// captured value. No other request or response value is included.

export const MAX_CATALOG_ENDPOINTS = 40;
export const MAX_WORKFLOW_CHARS = 500;
const MAX_SHAPE_CHARS = 1500;
const TRUNCATED = "\n… (truncated)";

const catalogEntrySchema = z.object({
  id: z.string().max(10),
  method: z.string().max(10),
  path: z.string().max(500),
  operation: z.string().max(120).optional(),
  kind: z.enum(["api", "form", "page"]),
  calls: z.number().int(),
  statuses: z.array(z.number().int()).max(10),
  query: z.string().max(MAX_SHAPE_CHARS).optional(),
  requestBody: z.string().max(MAX_SHAPE_CHARS).optional(),
  responseType: z.string().max(100),
  response: z.string().max(MAX_SHAPE_CHARS).optional(),
  markerInRequest: z.boolean(),
  markerInResponse: z.boolean(),
});
type CatalogEntry = z.infer<typeof catalogEntrySchema>;

export const explainRequestSchema = z.object({
  workflow: z.string().trim().min(1).max(MAX_WORKFLOW_CHARS),
  catalog: z.array(catalogEntrySchema).min(1).max(MAX_CATALOG_ENDPOINTS),
});
export type ExplainRequest = z.infer<typeof explainRequestSchema>;

export const explanationSchema = z.object({
  candidates: z
    .array(
      z.object({
        endpointId: z.string(),
        confidence: z.enum(["high", "medium", "low"]),
        reasoning: z.string(),
      }),
    )
    .describe("Up to 3 endpoints that implement the workflow, best first. Empty if none fits."),
  endpoints: z
    .array(z.object({ endpointId: z.string(), name: z.string(), purpose: z.string() }))
    .describe("A short name and one-sentence purpose for every endpoint in the catalog."),
  integrationNotes: z
    .array(z.string())
    .describe("Up to 3 notes for automating the workflow that the endpoint details do not already show. Empty if none."),
});
export type Explanation = z.infer<typeof explanationSchema>;

export function toCatalog(analysis: Analysis): CatalogEntry[] {
  return analysis.endpoints.slice(0, MAX_CATALOG_ENDPOINTS).map((endpoint) => ({
    id: endpoint.id,
    method: endpoint.method,
    path: endpoint.path.slice(0, 500),
    operation: endpoint.discriminator && `${endpoint.discriminator.name}=${endpoint.discriminator.value}`,
    kind: endpoint.kind,
    calls: endpoint.callCount,
    statuses: endpoint.statuses.slice(0, 10),
    query: endpoint.query && clip(formatShape(endpoint.query)),
    requestBody: endpoint.requestBody?.shape && clip(formatShape(endpoint.requestBody.shape)),
    responseType: endpoint.response.contentType,
    response: endpoint.response.shape && clip(formatShape(endpoint.response.shape)),
    markerInRequest: endpoint.markersInRequest.length > 0,
    markerInResponse: endpoint.markersInResponse.length > 0,
  }));
}

function clip(text: string): string {
  return text.length > MAX_SHAPE_CHARS ? text.slice(0, MAX_SHAPE_CHARS - TRUNCATED.length) + TRUNCATED : text;
}
