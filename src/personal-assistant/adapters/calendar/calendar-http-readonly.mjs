import { createHash } from "node:crypto";
import { wrapUntrustedData } from "../../security/untrusted-data.mjs";
import { createGoogleTokenClient } from "../../oauth/google-token-client.mjs";

const CAL_API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

function receipt(action, detail) {
  const body = { action, detail };
  return { ...body, sha256: createHash("sha256").update(JSON.stringify(body)).digest("hex"), at: new Date().toISOString() };
}

export function createCalendarHttpReadonlyClient(options = {}) {
  const tokenClient = createGoogleTokenClient(options);

  async function listUpcomingEvents({ timeMin, timeMax, maxResults = 25 } = {}) {
    const url = new URL(CAL_API);
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    url.searchParams.set("maxResults", String(maxResults));
    if (timeMin) url.searchParams.set("timeMin", timeMin);
    if (timeMax) url.searchParams.set("timeMax", timeMax);
    const res = await tokenClient.authorizedFetch(url);
    if (!res.ok) throw new Error(`Calendar list falló: ${res.status}`);
    const json = await res.json();
    const items = (json.items ?? []).map(evt => ({
      id: evt.id,
      summary: wrapUntrustedData("calendar:summary", evt.summary ?? "(sin título)"),
      description: wrapUntrustedData("calendar:description", evt.description ?? ""),
      start: evt.start?.dateTime ?? evt.start?.date ?? "",
      end: evt.end?.dateTime ?? evt.end?.date ?? "",
      status: evt.status ?? "confirmed"
    }));
    return {
      source: "calendar-readonly-http",
      fetchedAt: new Date().toISOString(),
      items,
      receipt: receipt("calendar.read.snapshot", { count: items.length })
    };
  }

  return { listUpcomingEvents, tokenClient };
}