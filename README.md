# Portal Trace

Finds the internal API call behind a workflow in a clinic web portal.

A HAR network capture, recorded on the customer's machine with the browser's built-in developer tools, goes in. Out comes the list of the portal's internal endpoints, ranked by how likely each is to be the call behind the described workflow, with request and response shapes, auth mechanism, the earlier calls each request depends on, and `fetch`/`curl` code.

## Run it

Requires Node 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # add your OpenAI key; optional
npm run dev                  # http://localhost:3000
```

Click one of the sample buttons on the start screen to see a result without recording anything. Without an API key everything works except the AI ranking and descriptions; the app says so and uses its built-in ranking.

```bash
npm test         # unit tests
npm run eval     # ranking accuracy: built-in ranking vs LLM
```

## How it is used

1. **Capture.** Someone at the clinic follows [docs/capture-guide.md](docs/capture-guide.md): open DevTools, tick *Preserve log*, perform one workflow using a distinctive test value such as `ZZTEST`, export a sanitized HAR.
2. **Analyze.** An engineer drops the HAR into the app, describes the workflow, and enters the marker values that were typed.
3. **Read the result.**
   - *Capture health* flags a bad capture first: no response bodies, no write requests, a marker that was never sent.
   - *Endpoints* are grouped and ranked. The request that carried a marker value ranks first.
   - Each endpoint shows its shapes, auth, the values it reuses from earlier responses (IDs, CSRF tokens) and where they came from, and request code.
   - The *AI recommendation* names the most likely call, explains why, and describes every endpoint.
   - *Export Markdown* produces a report built from structure and templates, without captured values, for an integration ticket.

## Why a HAR

The customer's machine allows no installs, no extensions and no remote browsers, and we cannot reach the portal ourselves. That leaves what the browser already ships with.

| Option | Verdict |
|---|---|
| DevTools HAR export | **Chosen.** No install. Includes request bodies and response bodies. Chrome's default export removes `Cookie`, `Set-Cookie` and `Authorization` headers. |
| DevTools "Copy all as HAR" | Supported through the paste box, for machines where downloads are blocked. |
| `chrome://net-export` | Rejected: never includes request bodies. |
| Bookmarklet or console script | Rejected: lost on every page navigation, misses form posts, blocked by many Content Security Policies. |
| Proxy, extension, hosted browser | Not allowed by the constraints. |

**Limit:** an administrator can disable DevTools (`DeveloperToolsAvailability = 2`). It is enabled by default, but where it is disabled the only route is an IT exception for the portal's URL. No capture method avoids this without installing something.

## Design

```
src/lib/            pure functions, no framework imports, unit-tested
  har.ts            parse and validate the HAR subset we read
  filter.ts         keep API calls; drop static files, preflights, third-party hosts
  endpoints.ts      template paths, group calls into endpoints
  shape.ts          infer structure (field names, types, formats) without values
  mask.ts           mask credentials
  auth.ts           detect bearer / cookie / CSRF / stripped-by-export
  provenance.ts     trace request values back to the response that issued them
  snippet.ts        fetch and curl code
  health.ts         capture health checks
  analyze.ts        composes the above and ranks
  catalog.ts        the value-free summary sent to the LLM, and its schemas
  markdown.ts       the value-free report
src/server/explain.ts          prompt + OpenAI structured-output call
src/app/api/explain/route.ts   the only server endpoint
src/components/                UI; ui.tsx holds the shared button, input, endpoint title and focus styles
evals/                         labeled cases and the accuracy script
```

### Decisions

**The HAR never leaves the browser tab.** A capture from an EHR contains patient data and session tokens. Parsing and analysis run client-side; nothing is uploaded or stored. The server has one stateless route. The cost is that results are not saved or shared (the Markdown report covers hand-off). Because the analysis is pure functions, moving it behind an API or a CLI is a small change.

**The LLM sees a structural summary, never request or response values.** For each endpoint it receives the method, templated path, operation name, kind (API, form post, page), call count, status codes, response content type, the field names with their types and formats, and whether a marker matched. It also receives the workflow text. Marker matching itself happens locally. The model therefore knows less than it could, but no field value is sent to a third party. Two caveats: operation names are captured values (below), and paths and field names are sent as captured unless they look like data (see Privacy).

**Code does what code can; the LLM does the rest.** Grouping, shapes, token tracing and snippets are deterministic, tested, and cannot be hallucinated. The model is used for the part that needs language: matching a workflow description to an endpoint, naming endpoints, and writing integration notes. Its output is schema-constrained, and endpoint ids it returns are checked against the catalog.

**Operations that share a URL are split by a discriminator field.** Many portals send every operation to one URL. OpenEMR saves and deletes appointments with the same `POST add_edit_event.php`, distinguished only by `form_action`. GraphQL and JSON-RPC do the same. Grouping therefore also keys on a short list of field names (`operationName`, `action`, `form_action`, `method`, …) when the value looks like an identifier. These operation names are the only captured values sent to the LLM.

**Ranking is a plain sort**, not a weighted score: a marker value in the request, then write methods, then a marker in the response, then recency. It is easy to explain and to change.

**Two renderings of each request.** *Example* uses the captured values with credentials masked, for the engineer's eyes. *Template* replaces every value with a typed placeholder and is what the report contains.

### What the AI adds

`npm run eval` checks whether the correct endpoint is ranked first on labeled captures, for the built-in ranking and for the LLM working from structure alone.

Top-1 accuracy on the four cases in `evals/cases.json` (two synthetic portals, one real OpenMRS capture), model `gpt-6.2-sol`:

| Ranking | Correct |
|---|---|
| Built-in, no markers | 3 / 4 |
| Built-in, with markers | 3 / 4 |
| LLM, structure only, no markers | 4 / 4 |

The case the built-in ranking misses is "search for a patient" in a capture that also books an appointment: the marker appears in both requests and the write wins. The LLM resolves it from the workflow text. Four cases show the mechanism works; they are far too few to be a benchmark. Adding a case is one entry in `cases.json`.

## Privacy and security

- The HAR is held in browser memory only. The server route stores and logs nothing from requests.
- The one outbound request is `POST /api/explain`, which the server forwards to OpenAI. It is sent when a capture is loaded or *Analyze* is pressed with the workflow field filled in, and not otherwise. `src/lib/catalog.ts` builds its whole payload, and the UI states what it contains next to the workflow field.
- The OpenAI call sets `store: false`. Without it the Responses API keeps each response for later retrieval (per the SDK, for at least 30 days). This does not change OpenAI's own data-retention terms for API traffic, which still apply.
- Credential masking is by header or field name (`authorization`, `cookie`, `password`, `token`, `csrf`, …) and by token pattern (`Bearer …`, JWTs). It is best-effort: a secret under an unremarkable name in an unremarkable format is not caught. For that reason the on-screen *example* is labeled as sensitive, and everything that leaves the tab is built from shapes rather than from masked values.
- A HAR is untrusted input. Parsing rebuilds every entry from the fields we read with the types we expect, and drops unusable ones. Its content is only ever rendered as text. Generated `curl` commands quote every argument and use `--form-string`, so a hostile capture cannot make a copied command run something else or upload a local file.
- Request bodies that cannot be parsed into fields (XML, SOAP) are not displayed, because they cannot be masked reliably.
- Paths and field names from the HAR reach the LLM prompt, so prompt injection is possible in principle. The model has no tools, its output is schema-constrained, unknown endpoint ids are dropped, and its text is displayed as text.
- Paths and field names can themselves hold data. Path segments that are numeric, UUIDs, hex, e-mail addresses, percent-encoded, or contain three or more digits are replaced, as are segments containing a marker; field names that do not look like identifiers become `{key}`. Known gap: a purely alphabetic value such as `/patients/jane-doe` still passes as structure.
- `/api/explain` has no authentication or rate limit. That is fine on localhost; a shared deployment must put it behind the team's SSO first, or anyone who can reach it can spend the API key.
- Using this with real patient data in production would need a BAA and zero-retention terms with the model provider, or a self-hosted model.

## Limits

- Tested with Chrome HAR exports. Other browsers' HARs lack Chrome's resource-type field; classification falls back to content types and is less precise.
- HTML responses are reported by content type only. Token tracing still searches their text, so hidden form tokens are found.
- WebSocket traffic is ignored.
- Same-site detection compares the last two host labels, which is wrong for suffixes such as `.co.uk` (it keeps too much rather than too little).
- Large captures are parsed on the main thread; a very large file freezes the tab briefly.
- The capture shows only what the workflow exercised. Endpoints the user did not trigger are not found.

## Next steps

- A customer-facing upload page that masks in the customer's browser before sending, replacing the manual file hand-off.
- Saved, shareable analyses per customer portal, and diffing two captures of the same workflow to separate constants from inputs.
- Mining the JavaScript bundles inside the HAR for endpoints the workflow did not hit.
- OpenAPI export, and a Web Worker for parsing.
