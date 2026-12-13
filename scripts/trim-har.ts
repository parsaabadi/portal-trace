// Shrinks a HAR for committing as a sample: keeps only same-site requests whose
// bodies the analysis reads, and removes credentials the way Chrome's sanitized
// export does. Use only on captures from public demo systems.
//
//   npx tsx scripts/trim-har.ts capture.har public/samples/name.har

import { readFileSync, writeFileSync } from "node:fs";
import { isSameSite, selectApiCalls } from "../src/lib/filter";
import { parseHar } from "../src/lib/har";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: tsx scripts/trim-har.ts <input.har> <output.har>");
  process.exit(1);
}

const CREDENTIAL_HEADERS = new Set(["cookie", "set-cookie", "authorization"]);
const TEXT_BODY = /json|html|xml|text\/plain/i;

const har = parseHar(readFileSync(input, "utf8"));
const { siteHost } = selectApiCalls(har);

const entries = har.log.entries
  .filter((entry) => {
    const type = entry.response.content?.mimeType ?? "";
    return isSameSite(new URL(entry.request.url).hostname, siteHost) && (TEXT_BODY.test(type) || entry.request.method !== "GET");
  })
  .map((entry) => ({
    startedDateTime: entry.startedDateTime,
    _resourceType: entry._resourceType,
    request: {
      method: entry.request.method,
      url: entry.request.url,
      headers: entry.request.headers.filter((h) => !CREDENTIAL_HEADERS.has(h.name.toLowerCase())),
      postData: entry.request.postData,
    },
    response: {
      status: entry.response.status,
      headers: entry.response.headers.filter((h) => !CREDENTIAL_HEADERS.has(h.name.toLowerCase())),
      content: entry.response.content,
    },
  }));

writeFileSync(output, JSON.stringify({ log: { version: "1.2", creator: { name: "trim-har", version: "1" }, entries } }));
console.log(`${har.log.entries.length} entries -> ${entries.length}, ${(readFileSync(output).length / 1024).toFixed(0)} KB`);
