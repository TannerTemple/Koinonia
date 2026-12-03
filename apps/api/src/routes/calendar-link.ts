import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { connectCalendarLinkSchema, type BusyInterval, type CalendarLinkBusy, type CalendarLinkStatus } from "@koinonia/shared";
import { HttpError, notFound, parse } from "../lib/errors";
import { parseIcs } from "../lib/ics";
import { FetchRefused, normalizeCalendarUrl } from "../lib/safe-fetch";
import { seal, unseal } from "../lib/seal";

const TTL_MS = 15 * 60_000;
const MIN_REFRESH_MS = 60_000;
const DAY = 86_400_000;

const MESSAGES: Record<string, string> = {
  bad_url: "That doesn't look like a calendar link. Copy the whole address.",
  not_https: "The link must start with https:// or webcal://.",
  blocked_address: "That address can't be used. Use the public or secret link your calendar gives you.",
  too_many_redirects: "That link kept redirecting. Copy it again from your calendar.",
  timeout: "Your calendar took too long to answer. Try again in a minute.",
  too_large: "That calendar is too big to read (over 3 MB).",
  http_error: "Your calendar didn't share anything at that link. Check it's the full, current link.",
  network: "Couldn't reach your calendar. Try again in a minute.",
  not_calendar: "That link didn't return a calendar. Copy the iCal/ICS link, not the page address.",
  key_lost: "The saved link can't be read any more. Remove it and paste it again.",
};
const messageOf = (code: string | null | undefined) => (code ? (MESSAGES[code] ?? MESSAGES.network!) : null);

/** Cached intervals never keep a title. */
const strip = (busy: BusyInterval[]) => busy.map(({ title: _title, ...rest }) => rest);

/**
 * A calendar link (ICS) as a busy-time source for the web and any calendar. The link is
 * stored encrypted and never returned; only busy intervals are cached, for 15 minutes,
 * without titles. All-day titles go back to the owner in the response only. Failures are
 * logged as a short code: never the link, the response or any event.
 */
export async function calendarLinkRoutes(app: FastifyInstance) {
  const { prisma, env, now, fetchCalendar } = app.deps;
  app.addHook("preHandler", app.authenticate);

  const secret = () => {
    if (env.CALENDAR_LINK_KEY) return env.CALENDAR_LINK_KEY;
    if (env.NODE_ENV === "production") throw new HttpError(503, "NOT_CONFIGURED", "Calendar links aren't switched on for this server yet.");
    return "development-only calendar link key, not for production";
  };

  async function read(url: URL, timezone: string) {
    const text = await fetchCalendar(url);
    if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) throw new FetchRefused("not_calendar");
    const at = now().getTime();
    return parseIcs(text, { from: at - DAY, to: at + 16 * DAY }, timezone).events;
  }

  const status = (row: { lastCheckedAt: Date | null; lastError: string | null } | null): CalendarLinkStatus => ({
    connected: !!row,
    lastCheckedAt: row?.lastCheckedAt?.toISOString() ?? null,
    lastError: messageOf(row?.lastError),
  });

  app.get("/me/calendar-link", async (request): Promise<CalendarLinkStatus> => {
    return status(await prisma.calendarLink.findUnique({ where: { userId: request.auth.user.id } }));
  });

  app.put("/me/calendar-link", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (request): Promise<CalendarLinkBusy> => {
    const { url: raw } = parse(connectCalendarLinkSchema, request.body);
    const key = secret();
    const user = request.auth.user;
    let busy: BusyInterval[];
    try {
      busy = await read(normalizeCalendarUrl(raw), user.timezone);
    } catch (err) {
      const code = err instanceof FetchRefused ? err.code : "network";
      request.log.info({ code }, "calendar link refused");
      throw new HttpError(400, "CALENDAR_LINK", messageOf(code)!);
    }
    const at = now();
    const data = { urlSealed: seal(normalizeCalendarUrl(raw).toString(), key), busy: strip(busy) as Prisma.InputJsonValue, busyFetchedAt: at, lastCheckedAt: at, lastError: null };
    await prisma.calendarLink.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    return { busy, checkedAt: at.toISOString(), fromCache: false, lastError: null };
  });

  app.get<{ Querystring: { refresh?: string } }>("/me/calendar-link/busy", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request): Promise<CalendarLinkBusy> => {
    const user = request.auth.user;
    const row = await prisma.calendarLink.findUnique({ where: { userId: user.id } });
    if (!row) throw notFound("A calendar link");
    const at = now();
    const age = row.busyFetchedAt ? at.getTime() - row.busyFetchedAt.getTime() : Infinity;
    const wantFresh = request.query.refresh === "1" ? age >= MIN_REFRESH_MS : age >= TTL_MS;
    const cached = (): CalendarLinkBusy => ({
      busy: (row.busy as BusyInterval[] | null) ?? [],
      checkedAt: (row.busyFetchedAt ?? at).toISOString(),
      fromCache: true,
      lastError: messageOf(row.lastError),
    });
    if (!wantFresh) return cached();

    const url = unseal(row.urlSealed, secret());
    let code: string;
    if (url) {
      try {
        const busy = await read(normalizeCalendarUrl(url), user.timezone);
        await prisma.calendarLink.update({ where: { userId: user.id }, data: { busy: strip(busy) as Prisma.InputJsonValue, busyFetchedAt: at, lastCheckedAt: at, lastError: null } });
        return { busy, checkedAt: at.toISOString(), fromCache: false, lastError: null };
      } catch (err) {
        code = err instanceof FetchRefused ? err.code : "network";
      }
    } else code = "key_lost";
    request.log.info({ code }, "calendar link check failed");
    await prisma.calendarLink.update({ where: { userId: user.id }, data: { lastCheckedAt: at, lastError: code } });
    // Old busy times are better than none, but only while they are still fairly recent.
    if (row.busyFetchedAt && age < DAY) return { ...cached(), lastError: messageOf(code) };
    throw new HttpError(502, "CALENDAR_LINK", messageOf(code)!);
  });

  app.delete("/me/calendar-link", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    await prisma.calendarLink.deleteMany({ where: { userId: request.auth.user.id } });
    return reply.status(204).send();
  });
}
