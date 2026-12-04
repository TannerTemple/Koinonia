import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CALENDAR_OAUTH_SCOPES, googleBusy, microsoftBusy } from "../src/lib/calendar-oauth";
import { loadEnv } from "../src/env";
import { createTestApp, resetDb, signUp, type TestContext } from "./helpers";

const from = new Date("2026-12-03T00:00:00Z");
const to = new Date("2026-12-17T00:00:00Z");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("calendar sign-in adapters (mocks only)", () => {
  it("asks for the narrowest scopes", () => {
    expect(CALENDAR_OAUTH_SCOPES.google).toEqual(["https://www.googleapis.com/auth/calendar.freebusy"]);
    expect(CALENDAR_OAUTH_SCOPES.microsoft).toContain("Calendars.ReadBasic");
    expect(CALENDAR_OAUTH_SCOPES.microsoft).not.toContain("Calendars.Read");
  });

  it("Google: freeBusy for the primary calendar, busy ranges only", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return json({ calendars: { primary: { busy: [{ start: "2026-12-04T18:00:00Z", end: "2026-12-04T19:00:00Z" }] } } });
    }) as typeof fetch;
    expect(await googleBusy(fake, "tok", from, to)).toEqual([{ start: Date.parse("2026-12-04T18:00:00Z"), end: Date.parse("2026-12-04T19:00:00Z") }]);
    expect(calls[0]!.url).toBe("https://www.googleapis.com/calendar/v3/freeBusy");
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: "primary" }] });
    await expect(googleBusy((async () => json({}, 401)) as typeof fetch, "t", from, to)).rejects.toThrow("google_freebusy_401");
  });

  it("Microsoft: calendarView with only times selected, pages followed, titles never requested", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      if (urls.length === 1)
        return json({
          value: [
            { start: { dateTime: "2026-12-04T18:00:00.0000000" }, end: { dateTime: "2026-12-04T19:00:00.0000000" }, showAs: "busy" },
            { start: { dateTime: "2026-12-05T18:00:00.0000000" }, end: { dateTime: "2026-12-05T19:00:00.0000000" }, showAs: "tentative" },
            { start: { dateTime: "2026-12-06T18:00:00.0000000" }, end: { dateTime: "2026-12-06T19:00:00.0000000" }, isCancelled: true },
          ],
          "@odata.nextLink": "https://graph.microsoft.com/v1.0/next",
        });
      return json({ value: [{ start: { dateTime: "2026-12-07T00:00:00.0000000" }, end: { dateTime: "2026-12-08T00:00:00.0000000" }, isAllDay: true, showAs: "free" }] });
    }) as typeof fetch;
    const busy = await microsoftBusy(fake, "tok", from, to);
    expect(busy).toHaveLength(3);
    expect(busy[1]).toMatchObject({ tentative: true });
    expect(busy[2]).toMatchObject({ allDay: true, startDay: "2026-12-07", endDay: "2026-12-08" });
    expect(urls[0]).toContain("$select=start,end,showAs,isAllDay,isCancelled");
    expect(urls[0]).not.toMatch(/subject|body|location|attendees/);
    expect(urls[1]).toBe("https://graph.microsoft.com/v1.0/next");
  });

  it("is off unless CALENDAR_OAUTH_ENABLED", () => {
    expect(loadEnv({ ...process.env, DATABASE_URL: "postgresql://x" }).CALENDAR_OAUTH_ENABLED).toBe(false);
    expect(loadEnv({ ...process.env, DATABASE_URL: "postgresql://x", CALENDAR_OAUTH_ENABLED: "true" }).CALENDAR_OAUTH_ENABLED).toBe(true);
  });
});

describe("GET /calendar-oauth", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb();
  });
  afterAll(async () => ctx.app.close());
  it("says it is off by default", async () => {
    const api = await signUp(ctx.app);
    expect((await api.call("GET", "/calendar-oauth")).body).toEqual({ enabled: false, providers: [] });
  });
});
