# Portal Trace

Finds the internal API call behind a workflow in a clinic web portal.

Input: a HAR network capture, recorded on the customer's machine with the browser's own developer tools. Output: the portal's internal endpoints, the call most likely behind the described workflow, request and response shapes, the auth mechanism, the values each request reuses from earlier responses, and `fetch`/`curl` code.

![The Booking sample analyzed](docs/screenshot.png)

## Run it

Requires Node 22.13+, 24 or 26+.

```bash
npm install                  # the peer-dependency warnings come from the lint plugins and can be ignored
cp .env.example .env.local   # optional: add an OpenAI key
npm run dev                  # http://127.0.0.1:3000
```

The sample buttons on the start screen show a result without recording anything. Without an API key everything works except matching the workflow to an endpoint and naming the endpoints. The screenshot was taken with a key.

```bash
npm test         # unit tests
npm run eval     # ranking accuracy; the LLM rows need a key and make 20 calls
npm run portal   # a local demo portal to record a capture from (demo / demo)
```

## How it is used

1. **Capture.** Someone at the clinic follows [docs/capture-guide.md](docs/capture-guide.md): open DevTools, tick *Keep log*, perform one workflow typing a test value such as `ZZTEST`, export the HAR.
2. **Analyze.** An engineer drops the file into the app, describes the workflow and enters the test values (markers).
3. **Read the result.** Notes on the capture come first (missing response bodies, a marker that was never sent). Endpoints are listed with the call that carried a marker on top, each with its shapes, auth, the values it reuses and where they were first seen, and request code. *Export Markdown* writes the same as a report without field values.
4. **Check it.** Fill in the placeholders in the `fetch` code and have it pasted into the DevTools console on the portal, where it runs inside the logged-in session. It sends a real request, so use test data. The `curl` code is for a machine that can reach the portal.

## Why a HAR

The customer's machine allows no installs, no extensions and no remote browsers, and the portal is not reachable from outside. That leaves what the browser ships with.

| Option | Verdict |
|---|---|
| DevTools HAR export | **Chosen.** Nothing to install. Includes request and response bodies. Chrome's default export removes `Cookie`, `Set-Cookie` and `Authorization` headers. |
| DevTools "Copy all as HAR" | Supported through the paste box, for machines where downloads are blocked. |
| `chrome://net-export` | Rejected: it does not record request bodies. |
| Bookmarklet or console script | Rejected: a script in the page is lost on every navigation, so it misses form posts and redirects. |
| Proxy, extension, hosted browser | Ruled out by the constraints. |

An administrator can disable DevTools (`DeveloperToolsAvailability = 2`). The policy covers the whole browser, so the only route is an IT exception for that user or machine.

## Design

```
src/lib/                       pure functions, unit-tested
  har.ts  filter.ts            parse the HAR; keep the portal's API calls
  endpoints.ts  shape.ts       group calls into endpoints; infer structure without values
  auth.ts  provenance.ts       detect auth; find request values in earlier responses
  mask.ts  snippet.ts          mask credentials; write fetch and curl
  analyze.ts  health.ts        compose and rank; notes on the capture
  catalog.ts  markdown.ts      the summary sent to the LLM; the report
src/server/explain.ts          prompt and OpenAI structured-output call
src/app/api/explain/route.ts   the only server endpoint
src/components/                the interface
evals/                         labeled cases and the accuracy script
```

**The HAR stays in the browser tab.** A capture from an EHR holds patient data, so parsing and analysis run client-side and nothing is uploaded or stored. The engineer runs the app locally; its server exists to hold the OpenAI key and make one call. The cost is that results are not saved; the Markdown report covers hand-off.

**The model handles only language.** Grouping, shapes, value tracing and request code are deterministic and tested. The model matches the workflow to an endpoint, names endpoints and writes integration notes. Its output is schema-constrained and the endpoint IDs it returns are checked against the list.

**What the model receives.** The workflow text and, per endpoint: method, templated path, operation name, kind, field names and types, response content type, status codes, call count and whether a marker matched. Markers are matched in the browser and are not sent.

**Operations that share a URL are split.** OpenEMR saves and deletes appointments through one `POST add_edit_event.php`, told apart by `form_action`; GraphQL and JSON-RPC work the same way. Calls are split by the value of a few field names (`operationName`, `action`, `form_action`, `method`, …) when it looks like an identifier.

**Ranking is a plain sort:** a marker in the request, then write methods, then a marker in the response, then recency. It does not read the workflow text. That is the model's part.

### Ranking accuracy

`npm run eval` checks whether the right endpoint comes first on the ten labeled cases in `evals/cases.json`: nine workflows over five captures, and one workflow that no call in its capture performs. Model `gpt-6.2-sol`, one run:

| Ranking | No markers | With markers |
|---|---|---|
| Built-in | 5 / 10 | 4 / 10 |
| LLM | 10 / 10 | 10 / 10 |

The built-in ranking misses searches and the sign-in in captures that also write, puts something first even when nothing fits, and follows the marker when the workflow is a different one: in both demo-portal captures the test value was typed while booking, so "delete an appointment" loses to the save.

Ten cases show how the parts behave. They are not a benchmark: four of the five captures come from portals written for this project, and one run does not show how much the model's answers vary.

## Privacy and security

- The only request that carries anything from a capture is `POST /api/explain`. It sends the workflow text and the summary built by `toCatalog` in `src/lib/catalog.ts` to OpenAI with `store: false`, and only when a workflow is entered. The server stores nothing, and when the call fails it logs only the error's name, status and code.
- Paths and names are sent as captured unless they look like data. Path segments that are numeric, UUIDs, long hex, e-mail addresses, percent-encoded, carry three or more digits or contain a marker are replaced, and field names that look like data become `{key}`. An alphabetic value such as `/patients/jane-doe` or an opaque ID such as `cus_NffrFeUf` passes as structure.
- Credentials are masked on screen by name (`authorization`, `cookie`, `password`, `token`, `csrf`, `session`, …) and by token pattern. A secret or record number under an ordinary name is not caught, so request code opens as a template with placeholders, captured values appear only in the example view, and the summary and report are built from shapes.
- A HAR and the model's reply are untrusted input. Both are rendered as text only, and the model's text is escaped in the report. Generated `curl` quotes every argument, drops control characters and uses `--form-string`, so a hostile capture cannot make a copied command run something else or upload a local file.
- The server listens on 127.0.0.1. The route accepts only JSON, which a page on another site cannot send without a preflight, and preflights get no CORS headers. It answers only to its own host names (`ALLOWED_HOSTS`), which stops a page that rebinds its domain to 127.0.0.1. It has no authentication or rate limit, so a shared deployment belongs behind SSO.
- Real patient data would need a BAA and zero-retention terms with the model provider, or a self-hosted model.
- Unrelated to captures: `npm run dev` and `npm run build` download the Geist fonts from Google.

## What was tested

- Captures recorded from Chrome by Playwright's HAR recorder: the public OpenMRS demo (patient search, the bundled sample), the public OpenEMR demo (login), and the local demo portal.
- A capture exported by hand from Safari's Web Inspector while using the demo portal. It is a bundled sample, with its session cookie and CSRF token replaced, and has regression tests.
- A capture written by Chrome's own DevTools exporter (Chrome 159, *Export HAR (sanitized)*). A script opened DevTools on the demo portal, performed the workflows and clicked the export button, so the file is what the exporter writes, but no person exported it. It is a bundled sample, with its CSRF token replaced, and has regression tests. It showed what the recorder's files hide: Chrome leaves form parameters percent-encoded and keeps response bodies only for the page open at export.
- Not tested: an export made by a person in Chrome's DevTools, any export from Edge, and a write workflow on a third-party portal.

## Limits

- Chrome is the supported browser. Edge has the same DevTools but was not tested.
- Chrome and Safari kept response bodies only for the page open at export. In a portal that loads a new page for each step, earlier calls come without their responses, so their response shapes and the source of traced values are missing. A note on the capture says so.
- Safari records a redirected form post under the address it redirected to, so the post is listed without its own address.
- A server-rendered page fetched without a query string is not listed, HTML responses are reported by content type only, and WebSocket traffic is ignored.
- Portals that put many operations on one URL in other ways (a routing query parameter, SOAP actions, OData or GraphQL batches) are reported as one endpoint.
- A fixed path segment or field name with three or more digits is taken for data, so `/forms/cms1500/save` and `/forms/ub9204/save` are reported as one endpoint.
- Values are traced by exact match, so a five-digit number can match an unrelated one. A marker that is a common word matches too much.
- An API on a different domain from the portal's pages is found only when no captured call went to the pages' own site; otherwise its host is hidden and named in the notes. Same-site detection compares the last two host labels, which keeps too much for suffixes such as `.co.uk`.
- Analysis runs on the main thread. An 83 MB capture with 5,000 calls took 2 to 16 seconds, depending on its endpoints and on values found in no response (Node, M3 Pro). Files over 500 MB are refused.
- The model sees the first 40 endpoints.

## Next steps

- A customer-facing page that masks in the customer's browser before upload.
- Saved analyses per portal, and diffing two captures of one workflow to separate constants from inputs.
- OpenAPI export, and a Web Worker for analysis.
