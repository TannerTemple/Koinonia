import type { BusyInterval } from "@koinonia/shared";

/**
 * Reading busy times from Google or Microsoft through sign-in, behind CALENDAR_OAUTH_ENABLED
 * (off by default). Only the adapters exist so far, tested against fakes; the connect flow,
 * encrypted token storage and refresh are listed in docs/CALENDAR_OAUTH_SETUP.md.
 *
 * Narrowest access:
 * - Google: https://www.googleapis.com/auth/calendar.freebusy ("View your availability in
 *   your calendars"): the freeBusy endpoint returns busy ranges only, never event details.
 * - Microsoft: Calendars.ReadBasic (no body or attachments), with calendarView and $select
 *   limited to start, end, showAs, isAllDay, isCancelled. getSchedule would be narrower in
 *   spirit but does not support personal Microsoft accounts.
 */
export const CALENDAR_OAUTH_SCOPES = {
  google: ["https://www.googleapis.com/auth/calendar.freebusy"],
  microsoft: ["offline_access", "Calendars.ReadBasic"],
} as const;

type Fetch = typeof fetch;

export async function googleBusy(fetchFn: Fetch, accessToken: string, from: Date, to: Date): Promise<BusyInterval[]> {
  const res = await fetchFn("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: "primary" }] }),
  });
  if (!res.ok) throw new Error(`google_freebusy_${res.status}`);
  const data = (await res.json()) as { calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> };
  return Object.values(data.calendars ?? {})
    .flatMap((c) => c.busy ?? [])
    .map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }))
    .filter((b) => b.end > b.start);
}

export async function microsoftBusy(fetchFn: Fetch, accessToken: string, from: Date, to: Date): Promise<BusyInterval[]> {
  const out: BusyInterval[] = [];
  let url: string | undefined =
    `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${encodeURIComponent(from.toISOString())}&endDateTime=${encodeURIComponent(to.toISOString())}` +
    `&$select=start,end,showAs,isAllDay,isCancelled&$top=200`;
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await fetchFn(url, { headers: { authorization: `Bearer ${accessToken}`, prefer: 'outlook.timezone="UTC"' } });
    if (!res.ok) throw new Error(`graph_calendarview_${res.status}`);
    const data = (await res.json()) as {
      value?: { start: { dateTime: string }; end: { dateTime: string }; showAs?: string; isAllDay?: boolean; isCancelled?: boolean }[];
      "@odata.nextLink"?: string;
    };
    for (const e of data.value ?? []) {
      if (e.isCancelled) continue;
      const start = Date.parse(`${e.start.dateTime.replace(/Z?$/, "")}Z`);
      const end = Date.parse(`${e.end.dateTime.replace(/Z?$/, "")}Z`);
      if (!(end > start)) continue;
      if (e.isAllDay) out.push({ start, end, allDay: true, startDay: e.start.dateTime.slice(0, 10), endDay: e.end.dateTime.slice(0, 10) });
      else out.push({ start, end, tentative: e.showAs === "tentative" || undefined, free: e.showAs === "free" || undefined });
    }
    url = data["@odata.nextLink"];
  }
  return out;
}
