import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { loadEnv } from "../src/env";
import { FetchRefused, isBlockedAddress, normalizeCalendarUrl, safeFetchText } from "../src/lib/safe-fetch";
import { seal, unseal } from "../src/lib/seal";
import { createMockProviders } from "../src/providers";
import { prisma, resetDb, signUp, type Api } from "./helpers";

describe("SSRF blocklist", () => {
  it("blocks private, loopback, link-local, metadata and other internal addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip"])
      expect(isBlockedAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "142.250.72.14", "17.253.144.10", "2607:f8b0:4005:80a::200e", "172.32.0.1"]) expect(isBlockedAddress(ip), ip).toBe(false);
  });

  it("accepts https and webcal links and refuses everything else", () => {
    expect(normalizeCalendarUrl("webcal://p01-caldav.icloud.com/published/2/abc").toString()).toBe("https://p01-caldav.icloud.com/published/2/abc");
    expect(normalizeCalendarUrl(" https://calendar.google.com/calendar/ical/x/private-y/basic.ics ").hostname).toBe("calendar.google.com");
    const refused = (u: string) => {
      try {
        normalizeCalendarUrl(u);
        return null;
      } catch (e) {
        return (e as FetchRefused).code;
      }
    };
    expect(refused("http://example.com/cal.ics")).toBe("not_https");
    expect(refused("file:///etc/passwd")).toBe("not_https");
    expect(refused("ftp://example.com/x")).toBe("not_https");
    expect(refused("https://localhost/x")).toBe("blocked_address");
    expect(refused("https://127.0.0.1/x")).toBe("blocked_address");
    expect(refused("https://[::1]/x")).toBe("blocked_address");
    expect(refused("https://169.254.169.254/latest/meta-data")).toBe("blocked_address");
    expect(refused("https://printer.local/x")).toBe("blocked_address");
    expect(refused("https://metadata.google.internal/x")).toBe("blocked_address");
    expect(refused("https://intranet/x")).toBe("blocked_address");
    expect(refused("https://example.com:8443/x")).toBe("blocked_address");
    expect(refused("https://user:pw@example.com/x")).toBe("bad_url");
    expect(refused("not a url")).toBe("bad_url");
  });

  it("refuses a host whose DNS answer is internal, at connect time", async () => {
    // "localhost" resolves to 127.0.0.1 / ::1; the guarded lookup must refuse it even when
    // the name check is bypassed (as with a public name that points inside: DNS rebinding).
    await expect(safeFetchText(new URL("https://localhost/x"), { timeoutMs: 3000 })).rejects.toMatchObject({ code: "blocked_address" });
  });

  it("seals the link so the database never holds it in the clear", () => {
    const sealed = seal("https://calendar.google.com/private-abc/basic.ics", "k".repeat(32));
    expect(sealed).not.toContain("private-abc");
    expect(unseal(sealed, "k".repeat(32))).toBe("https://calendar.google.com/private-abc/basic.ics");
    expect(unseal(sealed, "x".repeat(32))).toBeNull();
  });
});

const ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:1",
  "DTSTART:20261113T180000Z",
  "DTEND:20261113T190000Z",
  "SUMMARY:Secret therapy session",
  "LOCATION:Clinic on Main",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:2",
  "DTSTART;VALUE=DATE:20261114",
  "SUMMARY:Exam",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");
const LINK = "https://calendar.example.com/ical/me/private-TOPSECRET123/basic.ics";

let app: FastifyInstance;
let api: Api;
let logs: string[] = [];
let calls = 0;
let respond: () => Promise<string> = async () => ICS;
let current = new Date("2026-11-12T12:00:00Z");

beforeAll(async () => {
  app = await buildApp({
    prisma,
    providers: createMockProviders(),
    env: loadEnv({ ...process.env, LOG_LEVEL: "info" }),
    now: () => current,
    rateLimit: false,
    logger: true,
    logStream: { write: (line) => void logs.push(line) },
    fetchCalendar: async () => {
      calls++;
      return respond();
    },
  });
});
beforeEach(async () => {
  await resetDb();
  current = new Date("2026-11-12T12:00:00Z");
  logs = [];
  calls = 0;
  respond = async () => ICS;
  api = await signUp(app);
});
afterAll(async () => {
  await app.close();
});

describe("calendar link", () => {
  it("connects, returns busy times with the all-day title only, and stores neither titles nor the link", async () => {
    const res = await api.call("PUT", "/me/calendar-link", { url: LINK });
    expect(res.status).toBe(200);
    expect(res.body.busy).toEqual([
      { start: Date.parse("2026-11-13T18:00:00Z"), end: Date.parse("2026-11-13T19:00:00Z") },
      expect.objectContaining({ allDay: true, startDay: "2026-11-14", title: "Exam" }),
    ]);
    expect(JSON.stringify(res.body)).not.toContain("Secret");

    const row = await prisma.calendarLink.findUniqueOrThrow({ where: { userId: api.userId } });
    const stored = JSON.stringify(row);
    for (const word of ["Secret", "therapy", "Clinic", "Exam", "TOPSECRET123", "calendar.example.com"]) expect(stored, word).not.toContain(word);
    const logged = logs.join("\n");
    for (const word of ["Secret", "Clinic", "Exam", "TOPSECRET123"]) expect(logged, word).not.toContain(word);

    expect((await api.call("GET", "/me/calendar-link")).body).toEqual({ connected: true, lastCheckedAt: "2026-11-12T12:00:00.000Z", lastError: null });
  });

  it("serves the cache for 15 minutes (no titles), then reads again; refresh waits a minute", async () => {
    await api.call("PUT", "/me/calendar-link", { url: LINK });
    const cached = await api.call("GET", "/me/calendar-link/busy");
    expect(cached.body.fromCache).toBe(true);
    expect(JSON.stringify(cached.body)).not.toContain("Exam");
    expect((await api.call("GET", "/me/calendar-link/busy?refresh=1")).body.fromCache).toBe(true);
    current = new Date("2026-11-12T12:01:30Z");
    expect((await api.call("GET", "/me/calendar-link/busy?refresh=1")).body).toMatchObject({ fromCache: false, checkedAt: "2026-11-12T12:01:30.000Z" });
    current = new Date("2026-11-12T12:20:00Z");
    expect((await api.call("GET", "/me/calendar-link/busy")).body.fromCache).toBe(false);
    expect(calls).toBe(3);
  });

  it("explains failures plainly, logs only a code, and keeps recent busy times", async () => {
    respond = async () => {
      throw new FetchRefused("timeout");
    };
    const bad = await api.call("PUT", "/me/calendar-link", { url: LINK });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/took too long/);
    expect(await prisma.calendarLink.count()).toBe(0);

    respond = async () => "<html>Sign in</html>";
    expect((await api.call("PUT", "/me/calendar-link", { url: LINK })).body.error.message).toMatch(/didn't return a calendar/);
    expect((await api.call("PUT", "/me/calendar-link", { url: "http://example.com/x.ics" })).body.error.message).toMatch(/https/);

    respond = async () => ICS;
    await api.call("PUT", "/me/calendar-link", { url: LINK });
    respond = async () => {
      throw new FetchRefused("http_error");
    };
    current = new Date("2026-11-12T13:00:00Z");
    const stale = await api.call("GET", "/me/calendar-link/busy");
    expect(stale.body).toMatchObject({ fromCache: true, lastError: expect.stringMatching(/didn't share anything/) });
    expect((await api.call("GET", "/me/calendar-link")).body.lastError).toMatch(/didn't share anything/);
    current = new Date("2026-11-14T13:00:00Z");
    expect((await api.call("GET", "/me/calendar-link/busy")).status).toBe(502);
    expect(logs.join("\n")).not.toContain("TOPSECRET123");
  });

  it("Remove deletes the link and the cache; account deletion does too; nobody else can see it", async () => {
    await api.call("PUT", "/me/calendar-link", { url: LINK });
    const other = await signUp(app, { email: "someone@example.com" });
    expect((await other.call("GET", "/me/calendar-link")).body.connected).toBe(false);
    expect((await other.call("GET", "/me/calendar-link/busy")).status).toBe(404);
    expect((await api.call("DELETE", "/me/calendar-link")).status).toBe(204);
    expect(await prisma.calendarLink.count()).toBe(0);
    await api.call("PUT", "/me/calendar-link", { url: LINK });
    await prisma.user.delete({ where: { id: api.userId } });
    expect(await prisma.calendarLink.count()).toBe(0);
  });

  it("the export never includes the link", async () => {
    await api.call("PUT", "/me/calendar-link", { url: LINK });
    expect(JSON.stringify((await api.call("GET", "/me/export")).body)).not.toContain("TOPSECRET123");
  });
});
