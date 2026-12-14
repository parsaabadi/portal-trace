# Portal Trace

Finds the internal API call behind a workflow in a clinic web portal.

Someone at the clinic records one workflow with the browser's own developer tools and sends the capture, a HAR file. Portal Trace turns it into the portal's internal endpoints, the call most likely behind the workflow, request and response shapes, how the call authenticates, which values it reuses from earlier responses, and `fetch`/`curl` code.

![The Booking sample analyzed](docs/screenshot.png)

## Quick start

Requires Node 22.13+, 24 or 26+.

```bash
npm install                  # the peer-dependency warnings can be ignored
cp .env.example .env.local   # optional: add an OpenAI key
npm run dev                  # http://127.0.0.1:3000
```

Without an OpenAI key everything works except matching the workflow to an endpoint and naming the endpoints. The screenshot was taken with a key.

```bash
npm test         # unit tests
npm run eval     # ranking accuracy; the LLM rows need a key and make 20 calls
npm run portal   # a local demo portal to record from: http://127.0.0.1:4010, demo / demo
```

## Using it

1. **Capture.** Someone at the clinic follows the [capture guide](docs/capture-guide.md): open DevTools, tick *Keep log*, perform one workflow while typing a made-up value such as `ZZTEST`, export the HAR.
2. **Analyze.** An engineer drops the file into the app, describes the workflow and enters the typed values (markers).
3. **Read the result.** Notes on the capture come first (missing response bodies, a marker that was never sent), then the endpoints, with the call that carried a marker on top. *Export Markdown* writes a report without field values.
4. **Check it.** Fill in the placeholders in the `fetch` code and have it pasted into the DevTools console on the portal, where it runs in the logged-in session. It sends a real request, so use test data. `curl` is for a machine that can reach the portal.

Five sample buttons on the start screen show a result without a recording: the public OpenMRS demo, two synthetic portals, and the local demo portal as exported by Chrome and by Safari.

## Design

**Why a HAR.** The customer's machine allows no installs, no extensions and no remote browsers, and the portal is not reachable from outside, which leaves what the browser ships with. The DevTools HAR export includes request and response bodies, and Chrome's removes `Cookie`, `Set-Cookie` and `Authorization` headers by default. "Copy all as HAR" works through a paste box where downloads are blocked. The rejected options are in the [technical notes](docs/technical-notes.md#capture-options-considered).

**The capture stays in the browser tab.** It can hold patient data, so parsing and analysis run client-side and the file is never uploaded or stored. The one server route exists to hold the OpenAI key.

**Code does the analysis, the model handles language.** Pure, unit-tested functions in `src/lib/` do everything that has a right answer:

- **Operations.** Calls are grouped by method, host and templated path. Operations that share a URL, as in OpenEMR, GraphQL and JSON-RPC, are split by fields such as `operationName`, `action` and `form_action`.
- **Authentication.** Read from the request: the Authorization scheme, cookie names, CSRF tokens, and headers or query parameters that look like credentials.
- **Dependencies.** A request value such as an ID or a token that appears in an earlier response is listed with the call it was first seen in.
- **Ranking.** A plain sort: marker in the request, write method, marker in the response, recency. It does not read the workflow text.

The model (`gpt-6.2-sol` by default) matches the workflow to an endpoint, names the endpoints and writes up to three integration notes. Its reply is schema-constrained, and the endpoint IDs it returns are checked against the list.

## Testing and evaluation

`npm test` covers the analysis functions, the server route and regression cases on the bundled captures.

The captures came from public demos and portals written for this project, never a real customer portal:

- Playwright's HAR recorder on Chrome: the public OpenMRS demo (patient search), the public OpenEMR demo (login) and the local demo portal.
- Safari's Web Inspector: a hand export on the demo portal.
- Chrome 159's own DevTools exporter, driven by a script on the demo portal. The file is what the exporter writes, but no person exported it.

Not tested: a hand export from Chrome's DevTools, any export from Edge, and a write workflow on a third-party portal.

`npm run eval` checks whether the right endpoint comes first on ten labeled cases: nine workflows over five captures, and one workflow that no call in its capture performs. One run with `gpt-6.2-sol`:

| Ranking | No markers | With markers |
|---|---|---|
| Built-in | 5 / 10 | 4 / 10 |
| LLM | 10 / 10 | 10 / 10 |

The built-in ranking puts writes above reads, cannot say that nothing fits, and follows the marker even when the workflow is a different one. Ten cases show how the parts behave. They are not a benchmark: four of the five captures come from portals written for this project, and one run does not show how much the model's answers vary.

## Privacy, security and limits

- **Sent to OpenAI:** one request, only when a workflow is entered, with `store: false`. It holds the workflow text and, for up to 40 endpoints, the method, templated path, operation name, kind, field names and types, response content type, status codes, call count and whether a marker matched. Field values, headers and the markers stay in the browser.
- **What can still leak:** paths and field names are sent as captured unless they look like data, so `/patients/jane-doe` passes as structure. On screen, credentials are masked by name and token pattern, which misses a secret or record number under an ordinary name. Request code therefore opens as a template, and captured values appear only in the example view.
- **Security:** a capture and the model's reply are rendered as text only, and generated `curl` quotes every argument. The server listens on 127.0.0.1, accepts only JSON and answers only to its own host names. It has no authentication or rate limit, so a shared deployment belongs behind SSO.
- **Real patient data** would need a BAA and zero-retention terms with the model provider, or a self-hosted model.

The limits that matter most:

- Chrome is the supported browser. Where IT has disabled DevTools by policy, a capture needs an exception.
- Chrome and Safari kept response bodies only for the page open at export. In a portal that loads a new page for each step, earlier calls lose their response shapes and the source of traced values. A note on the capture says so.
- Grouping and tracing are heuristics. Other ways of routing many operations through one URL are reported as one endpoint, a path segment or field name with three or more digits is taken for data, and a five-digit number can match an unrelated one.

## More detail

- [docs/capture-guide.md](docs/capture-guide.md): the recording steps to send to a customer.
- [docs/technical-notes.md](docs/technical-notes.md): capture options considered, code map, analysis rules, data handling, security, browser findings, evaluation detail, all known limits and next steps.
