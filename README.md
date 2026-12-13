# Portal Trace

Finds the internal API call behind a workflow in a clinic web portal.

Input: a HAR network capture, recorded on the customer's machine with the browser's own developer tools. Output: the portal's internal endpoints, the call most likely behind the described workflow, request and response shapes, the auth mechanism, the values each request reuses from earlier responses, and `fetch`/`curl` code.

![The Booking sample analyzed](docs/screenshot.png)

## Run it

Requires Node 22.13 or newer in the 22 line, 24, or 26 and up.

```bash
npm install
cp .env.example .env.local   # optional: add an OpenAI key
npm run dev                  # http://127.0.0.1:3000
```

The sample buttons on the start screen show a result without recording anything. Without an API key everything works except matching the workflow to an endpoint and naming the endpoints.

```bash
npm test         # unit tests
npm run eval     # ranking accuracy, built-in and LLM
npm run portal   # a local demo portal to record a capture from (demo / demo)
```

## How it is used

1. **Capture.** Someone at the clinic follows [docs/capture-guide.md](docs/capture-guide.md): open DevTools, tick *Preserve log*, perform one workflow typing a test value such as `ZZTEST`, export the HAR.
2. **Analyze.** An engineer drops the file into the app, describes the workflow and enters the test values (markers).
3. **Read the result.** Notes on the capture come first (no response bodies, a marker that was never sent). Endpoints are listed with the call that carried a marker on top. Each one shows its shapes, auth, the IDs and tokens it reuses and where they were first seen, and request code. *Export Markdown* writes the same as a report without field values.
4. **Check it.** The `fetch` code, pasted into the DevTools console on the portal, repeats the call inside the logged-in session. The `curl` code is for a machine that can reach the portal.

## Why a HAR

The customer's machine allows no installs, no extensions and no remote browsers, and the portal is not reachable from outside. That leaves what the browser ships with.

| Option | Verdict |
|---|---|
| DevTools HAR export | **Chosen.** Nothing to install. Includes request and response bodies. Chrome's default export removes `Cookie`, `Set-Cookie` and `Authorization` headers. |
| DevTools "Copy all as HAR" | Supported through the paste box, for machines where downloads are blocked. |
| `chrome://net-export` | Rejected: it does not record request bodies. |
| Bookmarklet or console script | Rejected: lost on every navigation, misses form posts, blocked by many Content Security Policies. |
| Proxy, extension, hosted browser | Ruled out by the constraints. |

An administrator can disable DevTools (`DeveloperToolsAvailability = 2`). Where that is done, the only route is an IT exception for the portal's address.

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

**The HAR stays in the browser tab.** A capture from an EHR holds patient data, so parsing and analysis run client-side and nothing is uploaded or stored. The cost is that results are not saved; the Markdown report covers hand-off.

**The model handles only language.** Grouping, shapes, value tracing and request code are deterministic and tested. The model matches the workflow to an endpoint, names endpoints and writes integration notes. Its output is schema-constrained and endpoint IDs it returns are checked against the list.

**What the model receives.** Per endpoint: method, templated path, operation name, kind, field names and types, response content type, status codes, call count and whether a marker matched. Markers are matched in the browser.

**Operations that share a URL are split.** OpenEMR saves and deletes appointments through one `POST add_edit_event.php`, told apart by `form_action`; GraphQL and JSON-RPC work the same way. Calls are split by the value of a few field names (`operationName`, `action`, `form_action`, `method`, …) when it looks like an identifier. Batched or anonymous GraphQL queries are not split.

**Ranking is a plain sort:** a marker in the request, then write methods, then a marker in the response, then recency.

**Request code opens as a template,** with values replaced by placeholders. The captured values, credentials masked, are one click away.

### Ranking accuracy

`npm run eval` checks whether the right endpoint comes first on the seven labeled cases in `evals/cases.json` (two synthetic portals, OpenMRS, and the Safari export of the demo portal). Model `gpt-6.2-sol`, one run:

| Ranking | No markers | With markers |
|---|---|---|
| Built-in | 4 / 7 | 4 / 7 |
| LLM | 7 / 7 | 7 / 7 |

The built-in ranking misses reads in captures that also write, where the write wins, and it follows the marker even when the workflow is a different one: in the Safari capture the test value was typed while booking, so "delete an appointment" loses to the save. Seven cases show how the parts behave. They are not a benchmark.

## Privacy and security

- The one outbound request is `POST /api/explain`, forwarded to OpenAI with `store: false` and sent only when a workflow is entered. `toCatalog` in `src/lib/catalog.ts` builds its payload. The server stores and logs nothing from it.
- Paths and names are sent as captured unless they look like data. Path segments that are numeric, UUIDs, long hex, e-mail addresses, percent-encoded, carry three or more digits or contain a marker are replaced. Field names that do not look like identifiers, or contain a marker, become `{key}`. An alphabetic value such as `/patients/jane-doe` or an opaque ID such as `cus_NffrFeUf` passes as structure.
- Credentials are masked on screen by name (`authorization`, `cookie`, `password`, `token`, `csrf`, `session`, …) and by token pattern. A secret under an ordinary name in an ordinary format is not caught, so request code opens on the template, and the catalog and report are built from shapes.
- A HAR is untrusted input. Entries are rebuilt from the fields read and rendered as text only. Generated `curl` quotes every argument and uses `--form-string`, so a hostile capture cannot make a copied command upload a local file.
- The server listens on 127.0.0.1. The route accepts only JSON, which a form or script on another site cannot post without a preflight that the route does not answer, and it answers only to its own host names (`ALLOWED_HOSTS`, by default the local ones), which stops a page that rebinds its domain to 127.0.0.1. It has no authentication or rate limit, so a shared deployment belongs behind SSO.
- Real patient data would need a BAA and zero-retention terms with the model provider, or a self-hosted model.

## What was tested

- Captures recorded from Chrome by Playwright's HAR recorder: the public OpenMRS demo (patient search, the bundled sample), the public OpenEMR demo (login), and the local demo portal (login, search, JSON booking, legacy form save and delete).
- A capture exported by hand from Safari's Web Inspector while using the demo portal: search, JSON booking, legacy save and delete. It is bundled as a sample with its session cookie and CSRF token replaced, and has regression tests.
- Not tested: a file exported by hand from Chrome's DevTools, and a write workflow on a third-party portal.

## Limits

- Chrome and Edge are the supported browsers. Safari records a redirected form post under the address it redirected to, so the post is listed without its own address, and in the export tested it kept the response body of the last page only.
- Other browsers' HARs lack Chrome's resource-type field, so classification falls back to content types.
- A marker that is a common word matches too much. Use a made-up value.
- A fixed path segment with three or more digits is taken for data, so `/forms/cms1500/save` and `/forms/ub9204/save` are reported as one endpoint.
- An API on a different domain from the portal's pages is found only when no captured call went to the pages' own site. Otherwise its host is hidden and named in the notes.
- Same-site detection compares the last two host labels, which keeps too much for suffixes such as `.co.uk`.
- HTML responses are reported by content type only, and WebSocket traffic is ignored.
- Parsing runs on the main thread. A 75 MB capture with 5,000 calls takes about a second and a 300 MB one about three (Node, M3 Pro); the tab does not respond meanwhile. Files over 500 MB are refused.
- The model sees the first 40 endpoints.

## Next steps

- A customer-facing page that masks in the customer's browser before upload.
- Saved analyses per portal, and diffing two captures of one workflow to separate constants from inputs.
- OpenAPI export, and a Web Worker for parsing.
