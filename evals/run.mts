// Measures how often the right endpoint comes first: for the built-in ranking
// and for the LLM, each without and with marker values. The LLM gets what the
// app sends it, which with markers includes a flag on the endpoints that carried one.
// Run with: npm run eval
//
// The LLM columns need OPENAI_API_KEY (read from .env.local if present).

import { existsSync, readFileSync } from "node:fs";
import OpenAI from "openai";
import { Analysis, analyze } from "../src/lib/analyze";
import { toCatalog } from "../src/lib/catalog";
import { parseHar } from "../src/lib/har";
import { title } from "../src/lib/markdown";
import { DEFAULT_MODEL, explain } from "../src/server/explain";

interface Case {
  har: string;
  workflow: string;
  markers: string[];
  /**
   * Title of the endpoint that implements the workflow, as shown in the UI, or "(none)" when the
   * capture holds no such call. The built-in ranking always puts some endpoint first, so it cannot pass that case.
   */
  expected: string;
}

const cases: Case[] = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const apiKey = process.env.OPENAI_API_KEY;
const client = apiKey ? new OpenAI({ apiKey }) : undefined;
const model = process.env.OPENAI_MODEL || DEFAULT_MODEL;

const SKIPPED = "(skipped)";

const topTitle = (analysis: Analysis, id = "e1") => {
  const endpoint = analysis.endpoints.find((e) => e.id === id);
  return endpoint ? title(endpoint) : "(none)";
};

async function llmPick(analysis: Analysis, workflow: string): Promise<string> {
  if (!client) return SKIPPED;
  const explanation = await explain(client, { workflow, catalog: toCatalog(analysis) }, model);
  return topTitle(analysis, explanation.candidates[0]?.endpointId ?? "");
}

const columns = ["built-in, no markers", "built-in + markers", "LLM, no markers", "LLM + markers"];
const correct = columns.map(() => 0);

for (const testCase of cases) {
  const har = parseHar(readFileSync(testCase.har, "utf8"));
  const unmarked = analyze(har);
  const marked = analyze(har, testCase.markers);
  const picks = [
    topTitle(unmarked),
    topTitle(marked),
    await llmPick(unmarked, testCase.workflow),
    await llmPick(marked, testCase.workflow),
  ];

  console.log(`\n${testCase.workflow}  (${testCase.har})\n  expected: ${testCase.expected}`);
  picks.forEach((pick, i) => {
    const ok = pick === testCase.expected;
    if (ok) correct[i]++;
    console.log(`  ${pick === SKIPPED ? "-" : ok ? "✓" : "✗"} ${columns[i]}: ${pick}`);
  });
}

console.log(`\nTop-1 accuracy over ${cases.length} cases${client ? ` (model: ${model})` : ""}`);
columns.forEach((column, i) => {
  const skipped = column.startsWith("LLM") && !client;
  console.log(`  ${column.padEnd(22)} ${skipped ? "skipped: no OPENAI_API_KEY" : `${correct[i]}/${cases.length}`}`);
});
