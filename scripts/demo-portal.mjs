// A small clinic portal with made-up data, for recording captures to analyze.
// It has what real portals have: a form login that sets a session cookie, a CSRF
// token in the page, a JSON API, and a legacy form that saves and deletes through
// one URL. Everything is kept in memory; restart to reset.
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 4010);
const patients = [
  { pid: 10432, uuid: "3f6c1a52-8d0e-4b7a-9c35-0e1d2f4a6b78", name: "Avery Stone", birthDate: "1984-03-12" },
  { pid: 10518, uuid: "9b2e7d14-5a3c-4f80-b1d6-7c8e9f0a1b23", name: "Jordan Reyes", birthDate: "1991-11-02" },
  { pid: 10677, uuid: "c4d8e6f0-1b2a-4c3d-8e5f-6a7b8c9d0e1f", name: "Morgan Avery", birthDate: "1975-07-29" },
];
const appointments = [{ id: 1001, pid: 10432, date: "2027-01-15", reason: "Annual check-up" }];
let nextId = 1002;
const sessions = new Map(); // session ID -> CSRF token

const server = createServer((req, res) => {
  // A malformed request line or body must not take the server down.
  handle(req, res).catch(() => res.writeHead(400, { "Content-Type": "text/plain" }).end("Bad request"));
});

async function handle(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const route = `${req.method} ${url.pathname}`;
  const sessionId = /(?:^|; )portal_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  const csrf = sessions.get(sessionId);

  if (route === "GET /login") return html(res, loginPage());
  if (route === "POST /login") {
    const form = new URLSearchParams(await readBody(req));
    if (form.get("username") !== "demo" || form.get("password") !== "demo") return html(res, loginPage("Wrong username or password."), 401);
    const id = randomUUID();
    sessions.set(id, randomBytes(16).toString("hex"));
    return redirect(res, "/schedule", { "Set-Cookie": `portal_session=${id}; HttpOnly; SameSite=Lax; Path=/` });
  }
  if (!csrf) return url.pathname.startsWith("/api/") ? json(res, 401, { error: "Not signed in" }) : redirect(res, "/login");

  if (route === "GET /" || route === "GET /schedule") return html(res, schedulePage(csrf));
  if (route === "GET /api/patients") {
    const query = (url.searchParams.get("q") ?? "").toLowerCase();
    return json(res, 200, { results: patients.filter((p) => p.name.toLowerCase().includes(query)) });
  }
  if (route === "POST /api/appointments") {
    if (req.headers["x-csrf-token"] !== csrf) return json(res, 403, { error: "Invalid CSRF token" });
    const body = parseJson(await readBody(req));
    const patient = patients.find((p) => p.uuid === body?.patientUuid);
    if (!patient || !body.date) return json(res, 400, { error: "patientUuid and date are required" });
    const appointment = { id: nextId++, pid: patient.pid, date: String(body.date), reason: String(body.reason ?? "") };
    appointments.push(appointment);
    return json(res, 201, { id: appointment.id, status: "booked" });
  }
  if (route === "POST /legacy/appointment.php") {
    const form = new URLSearchParams(await readBody(req));
    if (form.get("csrf_token") !== csrf) return html(res, "<p>Invalid CSRF token.</p>", 403);
    if (form.get("form_action") === "save") {
      appointments.push({ id: nextId++, pid: Number(form.get("form_pid")), date: form.get("form_date"), reason: form.get("form_reason") });
    }
    if (form.get("form_action") === "delete") {
      const index = appointments.findIndex((a) => String(a.id) === form.get("form_id"));
      if (index >= 0) appointments.splice(index, 1);
    }
    return redirect(res, "/schedule");
  }
  res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
}

server.listen(PORT, "127.0.0.1", () => console.log(`Demo portal: http://127.0.0.1:${PORT} (sign in as demo / demo)`));

async function readBody(req) {
  let body = "";
  for await (const chunk of req) body += chunk;
  return body;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const json = (res, status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
const redirect = (res, location, headers = {}) => res.writeHead(302, { Location: location, ...headers }).end();
const html = (res, body, status = 200) =>
  res
    .writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
    .end(`<!doctype html><meta charset="utf-8"><title>Demo Clinic Portal</title><style>body { font: 15px system-ui; max-width: 44rem; margin: 2rem auto }</style>${body}`);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const patientName = (pid) => patients.find((p) => p.pid === pid)?.name ?? "Unknown";

function loginPage(error = "") {
  return `<h1>Demo Clinic Portal</h1><p>${escapeHtml(error)}</p>
    <form method="post" action="/login">
      <p><label>Username <input name="username" autofocus></label></p>
      <p><label>Password <input name="password" type="password"></label></p>
      <button>Sign in</button>
    </form>`;
}

function schedulePage(csrf) {
  const patientOptions = patients.map((p) => `<option value="${p.pid}">${escapeHtml(p.name)}</option>`).join("");
  const rows = appointments
    .map(
      (a) => `<tr><td>${a.id}</td><td>${escapeHtml(patientName(a.pid))}</td><td>${escapeHtml(a.date)}</td><td>${escapeHtml(a.reason)}</td>
        <td><form method="post" action="/legacy/appointment.php"><input type="hidden" name="csrf_token" value="${csrf}">
          <input type="hidden" name="form_action" value="delete"><input type="hidden" name="form_id" value="${a.id}"><button>Delete</button></form></td></tr>`,
    )
    .join("");
  return `<meta name="csrf-token" content="${csrf}">
    <h1>Schedule</h1>
    <table cellpadding="6"><tr><th>ID</th><th>Patient</th><th>Date</th><th>Reason</th><th></th></tr>${rows}</table>

    <h2>Book an appointment</h2>
    <p><input id="search" placeholder="Patient name"> <button id="find">Search</button></p>
    <p><select id="patient"></select> <input id="date" type="date"> <input id="reason" placeholder="Reason"> <button id="book">Book</button></p>
    <p id="message"></p>

    <h2>Add an appointment (legacy form)</h2>
    <form method="post" action="/legacy/appointment.php">
      <input type="hidden" name="csrf_token" value="${csrf}"><input type="hidden" name="form_action" value="save">
      <select name="form_pid">${patientOptions}</select> <input name="form_date" type="date" required> <input name="form_reason" placeholder="Reason">
      <button>Save</button>
    </form>

    <script>
      const $ = (id) => document.getElementById(id);
      $("find").onclick = async () => {
        const response = await fetch("/api/patients?q=" + encodeURIComponent($("search").value));
        const { results } = await response.json();
        $("patient").replaceChildren(...results.map((p) => new Option(p.name + " (" + p.birthDate + ")", p.uuid)));
        $("message").textContent = results.length + " found";
      };
      $("book").onclick = async () => {
        const response = await fetch("/api/appointments", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]').content },
          body: JSON.stringify({ patientUuid: $("patient").value, date: $("date").value, reason: $("reason").value }),
        });
        const result = await response.json();
        if (response.ok) location.reload();
        else $("message").textContent = result.error;
      };
    </script>`;
}
