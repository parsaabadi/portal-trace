import { Analysis, Endpoint } from "./analyze";
import { Explanation, MAX_CATALOG_ENDPOINTS } from "./catalog";
import { formatShape } from "./shape";
import { toCurl } from "./snippet";

/**
 * A report for an integration ticket, built from shapes and templates only.
 * Field values are left out; the host, paths, operation names and field names are kept.
 */
export function toMarkdown(analysis: Analysis, workflow: string, explanation?: Explanation): string {
  const described = new Map(explanation?.endpoints.map((e) => [e.endpointId, e]));
  const lines = [`# API trace: ${workflow || "unnamed workflow"}`, "", `Portal host: \`${analysis.siteHost}\``, ""];

  if (explanation) {
    const { candidates, integrationNotes } = explanation;
    lines.push(candidates.length === 0 ? "## No matching call found" : candidates.length === 1 ? "## Most likely call" : "## Most likely calls", "");
    for (const candidate of candidates) {
      const endpoint = analysis.endpoints.find((e) => e.id === candidate.endpointId);
      if (!endpoint) continue;
      const doubt = candidate.confidence === "high" ? "" : ` (${candidate.confidence} confidence)`;
      lines.push(`- ${code(title(endpoint))}${doubt}: ${plain(candidate.reasoning)}`);
    }
    if (candidates.length > 0) lines.push("");
    if (analysis.endpoints.length > MAX_CATALOG_ENDPOINTS) {
      lines.push(`Chosen from the first ${MAX_CATALOG_ENDPOINTS} of ${analysis.endpoints.length} endpoints in the list.`, "");
    }
    if (integrationNotes.length > 0) {
      lines.push("## Integration notes", "", ...integrationNotes.map((note) => `- ${plain(note)}`), "");
    }
  }

  lines.push("## Endpoints", "");
  for (const endpoint of analysis.endpoints) {
    const description = described.get(endpoint.id);
    lines.push(`### ${code(title(endpoint))}`, "");
    if (description) lines.push(`**${plain(description.name)}.** ${plain(description.purpose)}`, "");
    lines.push(`${endpoint.callCount === 1 ? "1 call" : `${endpoint.callCount} calls`}, status ${endpoint.statuses.join(", ")}.`, "");
    if (endpoint.redirected) {
      const { postedFrom } = endpoint.redirected;
      const where = postedFrom ? ` It is probably the action of a form on ${code(postedFrom)}.` : "";
      lines.push(`Recorded under the address it redirected to. The address it was sent to is not in the capture.${where}`, "");
    }

    if (endpoint.auth.length > 0) lines.push("**Authentication**", "", ...endpoint.auth.map((a) => `- ${a.detail}`), "");
    if (endpoint.prerequisites.length > 0) {
      lines.push("**Values seen in earlier responses**", "");
      for (const p of endpoint.prerequisites) {
        const origin = p.firstSeenIn
          ? `first seen in ${code(`${p.firstSeenIn.method} ${p.firstSeenIn.path}`)}`
          : "not in any earlier response in this capture";
        lines.push(`- ${code(p.usedIn)}: ${origin}`);
      }
      lines.push("");
    }
    if (endpoint.query) lines.push("**Query parameters**", "", fence(formatShape(endpoint.query), "ts"), "");
    if (endpoint.requestBody?.shape) {
      lines.push(`**Request body** (${endpoint.requestBody.contentType})`, "", fence(formatShape(endpoint.requestBody.shape), "ts"), "");
    }
    lines.push(`**Response** (${endpoint.response.contentType})`, "");
    if (endpoint.response.shape) lines.push(fence(formatShape(endpoint.response.shape), "ts"), "");
    lines.push("**Request template**", "", fence(toCurl(endpoint.template), "bash"), "");
  }
  return lines.join("\n");
}

export function title(endpoint: Endpoint): string {
  const operation = endpoint.discriminator ? ` [${endpoint.discriminator.name}=${endpoint.discriminator.value}]` : "";
  // The arrow marks a path that is where the call redirected to, not where it was sent.
  return `${endpoint.method} ${endpoint.redirected ? "→ " : ""}${endpoint.path}${operation}`;
}

// Paths and field names come from the capture. In a code span they cannot turn into links or headings.
function code(text: string): string {
  return `\`${text.replaceAll("`", "")}\``;
}

// Text written by the model. A capture can try to steer it through a path or a field name, so
// its text is kept to one line and cannot form a link, an image, HTML or a code span.
function plain(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[\\`[\]<>]/g, "\\$&");
}

function fence(code: string, language: string): string {
  return `\`\`\`${language}\n${code}\n\`\`\``;
}
