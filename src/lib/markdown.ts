import { Analysis, Endpoint } from "./analyze";
import { Explanation } from "./catalog";
import { formatShape } from "./shape";
import { toCurl } from "./snippet";

/**
 * A report for an integration ticket. It is built from shapes and templates
 * only, so it contains no captured values and is safe to paste elsewhere.
 */
export function toMarkdown(analysis: Analysis, workflow: string, explanation?: Explanation): string {
  const names = new Map(explanation?.endpoints.map((e) => [e.endpointId, e]));
  const lines = [`# API trace: ${workflow || "unnamed workflow"}`, "", `Portal host: \`${analysis.siteHost}\``, ""];

  if (explanation && explanation.candidates.length > 0) {
    lines.push("## Most likely calls", "");
    for (const candidate of explanation.candidates) {
      const endpoint = analysis.endpoints.find((e) => e.id === candidate.endpointId);
      if (endpoint) lines.push(`- **${title(endpoint)}** (${candidate.confidence} confidence): ${candidate.reasoning}`);
    }
    lines.push("");
    if (explanation.integrationNotes.length > 0) {
      lines.push("## Integration notes", "", ...explanation.integrationNotes.map((note) => `- ${note}`), "");
    }
  }

  lines.push("## Endpoints", "");
  for (const endpoint of analysis.endpoints) {
    const described = names.get(endpoint.id);
    lines.push(`### ${title(endpoint)}`, "");
    if (described) lines.push(`**${described.name}.** ${described.purpose}`, "");
    lines.push(`Seen ${endpoint.callCount}×, status ${endpoint.statuses.join(", ")}.`, "");

    if (endpoint.auth.length > 0) lines.push("**Auth**", "", ...endpoint.auth.map((a) => `- ${a.detail}`), "");
    if (endpoint.prerequisites.length > 0) {
      lines.push("**Values issued by earlier calls**", "");
      for (const p of endpoint.prerequisites) {
        lines.push(`- \`${p.usedIn}\` ← ${p.source ? `\`${p.source.method} ${p.source.path}\`` : "source not in this capture"}`);
      }
      lines.push("");
    }
    if (endpoint.query) lines.push("**Query**", "", fence(formatShape(endpoint.query), "ts"), "");
    if (endpoint.requestBody?.shape) {
      lines.push(`**Request body** (${endpoint.requestBody.contentType})`, "", fence(formatShape(endpoint.requestBody.shape), "ts"), "");
    }
    lines.push(`**Response** (${endpoint.response.contentType})`, "");
    if (endpoint.response.shape) lines.push(fence(formatShape(endpoint.response.shape), "ts"), "");
    lines.push("**Template**", "", fence(toCurl(endpoint.template), "bash"), "");
  }
  return lines.join("\n");
}

export function title(endpoint: Endpoint): string {
  const operation = endpoint.discriminator ? ` [${endpoint.discriminator.name}=${endpoint.discriminator.value}]` : "";
  return `${endpoint.method} ${endpoint.path}${operation}`;
}

function fence(code: string, language: string): string {
  return `\`\`\`${language}\n${code}\n\`\`\``;
}
