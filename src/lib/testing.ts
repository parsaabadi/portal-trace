import { Har, HarEntry, NameValue } from "./har";

// Builders for synthetic captures used by the tests. Nothing here is real data.

interface EntryOptions {
  method?: string;
  type?: string;
  status?: number;
  requestHeaders?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  responseType?: string;
  response?: unknown;
}

export function entry(url: string, options: EntryOptions = {}): HarEntry {
  const { method = "GET", type = "fetch", status = 200, requestHeaders = {}, json, form, response } = options;
  const responseType = options.responseType ?? (typeof response === "string" ? "text/html" : "application/json");

  let postData: HarEntry["request"]["postData"];
  if (json !== undefined) postData = { mimeType: "application/json", text: JSON.stringify(json) };
  if (form) postData = { mimeType: "application/x-www-form-urlencoded", text: new URLSearchParams(form).toString() };

  return {
    startedDateTime: "2026-01-01T00:00:00.000Z",
    _resourceType: type,
    request: { method, url, headers: headers(requestHeaders), postData },
    response: {
      status,
      headers: [],
      content: {
        mimeType: responseType,
        text: response === undefined ? undefined : typeof response === "string" ? response : JSON.stringify(response),
      },
    },
  };
}

export function har(...entries: HarEntry[]): Har {
  return { log: { entries } };
}

function headers(record: Record<string, string>): NameValue[] {
  return Object.entries(record).map(([name, value]) => ({ name, value }));
}

export const SECRETS = {
  cookie: "PHPSESSID=4f3c2b1a0d9e8f7a6b5c",
  password: "hunter2-very-secret",
  csrf: "csrf-7c1d9a44e02b4f6a",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.c2lnbmF0dXJlLXZhbHVl",
};

export const PATIENT_UUID = "7b0f3a52-9c1e-4d7a-8f21-3e5a6c9d0b14";
export const MARKER = "ZZTEST";
const SITE = "https://portal.clinic.example";
// The login response issues the JWT that later calls send as a bearer token.
const AUTH = { Authorization: `Bearer ${SECRETS.jwt}`, Cookie: SECRETS.cookie };

/**
 * A small modern portal: log in, search for a patient, open the booking page
 * (which issues a CSRF token), then book an appointment for the patient.
 */
export function bookingCapture(): Har {
  return har(
    entry(`${SITE}/app`, { type: "document", response: "<html><body>app shell</body></html>" }),
    entry(`${SITE}/static/app.js`, { type: "script", responseType: "application/javascript", response: "console.log(1)" }),
    entry(`${SITE}/api/login`, {
      method: "POST",
      json: { username: "nurse.demo", password: SECRETS.password },
      response: { token: SECRETS.jwt },
    }),
    entry(`${SITE}/api/patients?q=${MARKER}&limit=10`, {
      requestHeaders: AUTH,
      response: { results: [{ uuid: PATIENT_UUID, name: `${MARKER} Patient`, birthdate: "1980-04-12" }] },
    }),
    entry(`${SITE}/api/patients/${PATIENT_UUID}`, {
      requestHeaders: AUTH,
      response: { uuid: PATIENT_UUID, name: `${MARKER} Patient`, phone: null },
    }),
    entry(`${SITE}/booking/new`, {
      type: "document",
      requestHeaders: AUTH,
      response: `<html><meta name="csrf-token" content="${SECRETS.csrf}"></html>`,
    }),
    entry(`${SITE}/api/appointments`, { method: "OPTIONS", status: 204 }),
    entry(`${SITE}/api/appointments`, {
      method: "POST",
      requestHeaders: { ...AUTH, "X-CSRF-Token": SECRETS.csrf, "Content-Type": "application/json", "User-Agent": "Chrome" },
      json: { patientUuid: PATIENT_UUID, start: "2026-02-03T09:30:00Z", reason: `${MARKER} follow-up`, notify: true },
      status: 201,
      response: { id: 88213, status: "BOOKED" },
    }),
    entry("https://analytics.tracker.example/collect", { method: "POST", json: { event: "booked" } }),
    entry(`${SITE}/api/notifications`, { requestHeaders: AUTH, response: { unread: 0 } }),
  );
}

/**
 * A legacy portal in the style of OpenEMR: every appointment operation posts a
 * form to the same PHP page, and a form field says which operation it is.
 */
export function legacyCapture(): Har {
  const page = `${SITE}/interface/main/calendar/add_edit_event.php`;
  const post = (eid: string, form: Record<string, string>) =>
    entry(`${page}?eid=${eid}`, { method: "POST", type: "document", form, response: "<html><script>dlgclose()</script></html>" });
  return har(
    entry(`${page}?eid=0`, { type: "document", response: "<html><form></form></html>" }),
    post("0", { form_action: "save", form_title: `${MARKER} visit`, form_date: "02/03/2026", form_pid: "10432" }),
    post("771", { form_action: "delete", form_pid: "10432" }),
  );
}
