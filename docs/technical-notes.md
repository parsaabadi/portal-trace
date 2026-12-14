# Technical notes

Detail behind the [README](../README.md): the options that were weighed, how the analysis works, how data is handled, what the test captures showed, and every known limit.

## Capture options considered

The customer's machine allows no installs, no extensions and no remote browsers, and the portal is not reachable from outside.

| Option | Verdict |
|---|---|
| DevTools HAR export | **Chosen.** Nothing to install. Includes request and response bodies. Chrome's default export removes `Cookie`, `Set-Cookie` and `Authorization` headers. |
| DevTools "Copy all as HAR" | Supported through the paste box, for machines where downloads are blocked. |
| `chrome://net-export` | Rejected: it does not record request bodies. |
| Bookmarklet or console script | Rejected: a script in the page is lost on every navigation, so it misses form posts and redirects. |
| Proxy, extension, hosted browser | Ruled out by the constraints. |

An administrator can disable DevTools (`DeveloperToolsAvailability = 2`). The policy covers the whole browser, so the only route is an IT exception for that user or machine.

## Code map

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
scripts/demo-portal.mjs        the local demo portal
```

## Analysis rules

**Which calls are kept.** In a Chrome export, `xhr` and `fetch` requests, form posts, and page loads that carry a query string. Other exports have no resource types, so calls are classified by content type. Preflights, static files, WebSocket handshakes and calls to other sites are dropped; the hidden hosts are named in the notes on the capture.

**Endpoints.** Calls are grouped by method, host and templated path. A path segment that is numeric, a UUID or long hex becomes `{id}`, and one that looks like other data becomes `{value}`.

**Operations that share a URL.** OpenEMR saves and deletes appointments through one `POST add_edit_event.php`, told apart by `form_action`; GraphQL and JSON-RPC work the same way. Calls are split by the value of `operationName`, `action`, `form_action`, `method`, `op`, `cmd` or `__EVENTTARGET` when that value looks like an identifier.

**Shapes.** Request and response structure is inferred from the calls that succeeded: field names, types and formats such as `uuid` or `date-time`, with no values.

**Authentication.** Reported from the request: the Authorization scheme, the names of cookies sent, CSRF tokens in headers or form fields, and headers or query parameters that look like credentials. When a capture has no `Cookie` or `Authorization` header, as in a sanitized export, the result says so, and that the call probably needs a session cookie or an Authorization token.

**Values seen in earlier responses.** A request value is listed when it appears as a whole token in an earlier text response from the portal's own site, with the call it was first seen in. Only distinctive values are traced: UUIDs, numbers of five or more digits, and strings of eight or more characters that contain a digit or sit under a credential name. A UUID that no response contains is listed without a source. Matching is by text, so it shows where a value was first seen, which is usually, not always, the call that issued it.

**Ranking** is a plain sort: a marker in the request, then write methods, then a marker in the response, then recency. It does not read the workflow text. That is the model's part.

**The model.** `src/server/explain.ts` sends the workflow and the summary to OpenAI's Responses API with a zod schema as the output format. The reply names up to three candidate endpoints with a confidence and a reason, a short name and purpose for each endpoint, and up to three integration notes. Endpoint IDs that are not in the list are dropped. `OPENAI_MODEL` overrides the default model.

## Data handling

- The app runs on the engineer's machine. The capture is parsed and analyzed in the browser tab and is never uploaded or stored, so results are not saved; the Markdown report covers hand-off.
- The only request that carries anything from a capture is `POST /api/explain`. It sends the workflow text and the summary built by `toCatalog` in `src/lib/catalog.ts` to OpenAI with `store: false`, and only when a workflow is entered. The server stores nothing, and when the call fails it logs only the error's name, status and code.
- The summary holds, per endpoint: method, templated path, operation name, kind, field names and types, response content type, status codes, call count and whether a marker matched. Markers are matched in the browser and are not sent. The first 40 endpoints in the list are sent.
- Paths and names are sent as captured unless they look like data. Path segments that are numeric, UUIDs, long hex, e-mail addresses, percent-encoded, carry three or more digits or contain a marker are replaced, and field names that look like data become `{key}`. An alphabetic value such as `/patients/jane-doe` or an opaque ID such as `cus_NffrFeUf` passes as structure.
- Credentials are masked on screen by name (`authorization`, `cookie`, `password`, `token`, `csrf`, `session`, …) and by token pattern. A secret or record number under an ordinary name is not caught, so request code opens as a template with placeholders, captured values appear only in the example view, and the summary and report are built from shapes.
- Real patient data would need a BAA and zero-retention terms with the model provider, or a self-hosted model.

## Security

- A HAR and the model's reply are untrusted input. Both are rendered as text only, and the model's text is escaped in the report. Generated `curl` quotes every argument, drops control characters and uses `--form-string`, so a hostile capture cannot make a copied command run something else or upload a local file.
- The server listens on 127.0.0.1. The route accepts only JSON, which a page on another site cannot send without a preflight, and preflights get no CORS headers. It answers only to its own host names (`ALLOWED_HOSTS`, by default the local ones), which stops a page that rebinds its domain to 127.0.0.1.
- The route requires a `Content-Length`, refuses bodies over 300,000 bytes, and validates the request against a schema before calling the model.
- It has no authentication or rate limit, so a shared deployment belongs behind SSO.

## What the test captures showed

- **Playwright's HAR recorder on Chrome:** the public OpenMRS demo (patient search, the bundled sample), the public OpenEMR demo (login), and the local demo portal (login, search, JSON booking, legacy form save and delete).
- **Safari's Web Inspector, exported by hand** while using the demo portal. It is a bundled sample, with its session cookie and CSRF token replaced, and has regression tests. Safari records a redirected form post under the address it redirected to, and kept the response body of the last page only.
- **Chrome's own DevTools exporter** (Chrome 159, *Export HAR (sanitized)*). A script opened DevTools on the demo portal, performed the workflows and clicked the export button, so the file is what the exporter writes, but no person exported it. It is a bundled sample, with its CSRF token replaced, and has regression tests. It showed what the recorder's files hide: Chrome leaves form parameters percent-encoded and keeps response bodies only for the page open at export. A second export, made while the page that issued a search was still open, kept that page's body and the search response, but not the body of the login page before it.
- **Not tested:** an export made by a person in Chrome's DevTools, any export from Edge, a write workflow on a third-party portal, and a real customer portal.

## Evaluation detail

`npm run eval` checks whether the right endpoint comes first on the ten labeled cases in `evals/cases.json`: nine workflows over five captures (two synthetic portals, OpenMRS, and the Safari and Chrome exports of the demo portal), and one workflow that no call in its capture performs. The LLM columns need `OPENAI_API_KEY` and make 20 calls. Model `gpt-6.2-sol`, one run:

| Ranking | No markers | With markers |
|---|---|---|
| Built-in | 5 / 10 | 4 / 10 |
| LLM | 10 / 10 | 10 / 10 |

The built-in ranking misses searches and the sign-in in captures that also write, where a write wins. Between two unmarked writes it takes the later one. It puts something first even when nothing fits. And it follows the marker when the workflow is a different one: in both demo-portal captures the test value was typed while booking, so "delete an appointment" loses to the save, which is why markers cost it a case here.

Ten cases show how the parts behave. They are not a benchmark: four of the five captures come from portals written for this project, and one run does not show how much the model's answers vary.

## Limits

- Chrome is the supported browser. Edge has the same DevTools but was not tested.
- Chrome and Safari kept response bodies only for the page open at export. In a portal that loads a new page for each step, earlier calls come without their responses, so their response shapes and the source of traced values are missing. A note on the capture says so.
- Safari records a redirected form post under the address it redirected to, so the post is listed without its own address.
- Other browsers' HARs lack Chrome's resource types, so classification falls back to content types.
- A server-rendered page fetched without a query string is not listed, HTML responses are reported by content type only, and WebSocket traffic is ignored.
- Portals that put many operations on one URL in other ways (a routing query parameter, SOAP actions, OData or GraphQL batches) are reported as one endpoint.
- A fixed path segment or field name with three or more digits is taken for data, so `/forms/cms1500/save` and `/forms/ub9204/save` are reported as one endpoint.
- Values are traced by exact match, so a five-digit number can match an unrelated one. A marker that is a common word matches too much.
- An API on a different domain from the portal's pages is found only when no captured call went to the pages' own site; otherwise its host is hidden and named in the notes. Same-site detection compares the last two host labels, which keeps too much for suffixes such as `.co.uk`.
- Analysis runs on the main thread, and the tab does not respond meanwhile. An 83 MB capture with 5,000 calls took 2 to 16 seconds, depending on its endpoints and on values found in no response (Node, M3 Pro). Files over 500 MB are refused.
- The model sees the first 40 endpoints.

## Setup notes

- `npm install` prints peer-dependency warnings. They come from the lint plugins and can be ignored.
- `npm run dev` and `npm run build` download the Geist fonts from Google, so a build needs that connection. Nothing from a capture is involved.

## Next steps

- A customer-facing page that masks in the customer's browser before upload.
- Saved analyses per portal, and diffing two captures of one workflow to separate constants from inputs.
- OpenAPI export, and a Web Worker for analysis.
