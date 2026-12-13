// Measures how often the right endpoint is ranked first, for the built-in
// ranking with and without marker values, and for the LLM (which never sees
// values, with or without markers). Run with: npm run eval
//
// The LLM column needs OPENAI_API_KEY (read from .env.local if present).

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
  /** Title of the endpoint that implements the workflow, as shown in the UI. */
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

const columns = ["heuristic, no markers", "heuristic + markers", "LLM, no markers"] as const;
const correct = [0, 0, 0];

for (const testCase of cases) {
  const har = parseHar(readFileSync(testCase.har, "utf8"));
  const unmarked = analyze(har);
  const marked = analyze(har, testCase.markers);
  const picks = [topTitle(unmarked), topTitle(marked), await llmPick(unmarked, testCase.workflow)];

  console.log(`\n${testCase.workflow}  (${testCase.har})\n  expected: ${testCase.expected}`);
  picks.forEach((pick, i) => {
    const ok = pick === testCase.expected;
    if (ok) correct[i]++;
    console.log(`  ${pick === SKIPPED ? "-" : ok ? "✓" : "✗"} ${columns[i]}: ${pick}`);
  });
}

console.log(`\nTop-1 accuracy over ${cases.length} cases${client ? ` (model: ${model})` : ""}`);
columns.forEach((column, i) => {
  const skipped = i === 2 && !client;
  console.log(`  ${column.padEnd(24)} ${skipped ? "skipped: no OPENAI_API_KEY" : `${correct[i]}/${cases.length}`}`);
});
