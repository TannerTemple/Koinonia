import { addDays, isValidTimezone, wallToInstant, type BusyInterval, type Day } from "@koinonia/shared";

/**
 * A small iCalendar (RFC 5545) reader for busy times. It keeps only what the free-time engine
 * needs: start, end, all-day, tentative, free, and the title of ALL-DAY events (for the owner's
 * "All day: Exam" note, returned in one response and never stored). Timed events' titles,
 * descriptions, locations and attendees are not even read.
 *
 * Supports: VALUE=DATE, UTC and TZID times (IANA and common Windows names), floating times,
 * DURATION, RRULE (DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY incl.
 * ordinals, BYMONTHDAY, BYMONTH, WKST), EXDATE, RECURRENCE-ID overrides, STATUS and TRANSP.
 * Not supported (ignored): BYSETPOS, BYWEEKNO, BYYEARDAY, HOURLY/MINUTELY/SECONDLY, RDATE.
 */

const WINDOWS_ZONES: Record<string, string> = {
  "Pacific Standard Time": "America/Los_Angeles",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Central Standard Time": "America/Chicago",
  "Eastern Standard Time": "America/New_York",
  "Atlantic Standard Time": "America/Halifax",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "Singapore Standard Time": "Asia/Singapore",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "E. Australia Standard Time": "Australia/Brisbane",
  "New Zealand Standard Time": "Pacific/Auckland",
  "SA Pacific Standard Time": "America/Bogota",
  "E. South America Standard Time": "America/Sao_Paulo",
  "Mexico Standard Time": "America/Mexico_City",
  "Central Standard Time (Mexico)": "America/Mexico_City",
  "South Africa Standard Time": "Africa/Johannesburg",
  "Arabian Standard Time": "Asia/Dubai",
  "Israel Standard Time": "Asia/Jerusalem",
  UTC: "UTC",
};

export function resolveZone(tzid: string | undefined, fallback: string): string {
  if (!tzid) return fallback;
  const clean = tzid.replace(/^"|"$/g, "").replace(/^\/[^/]*\/[^/]*\//, ""); // "/mozilla.org/20050126_1/Europe/Berlin"
  if (isValidTimezone(clean)) return clean;
  if (WINDOWS_ZONES[clean]) return WINDOWS_ZONES[clean];
  return fallback;
}

type Prop = { name: string; params: Record<string, string>; value: string };

function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=a;PARAM2="b:c":VALUE  (the first colon outside quotes ends the parameters)
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ":" && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [rawName, ...rawParams] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: (rawName ?? "").toUpperCase(), params, value: line.slice(colon + 1) };
}

const unescapeText = (v: string) => v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

type When = { allDay: true; day: Day } | { allDay: false; instant: number; zone: string; wall?: { day: Day; minutes: number } };

function parseWhen(prop: Prop, defaultZone: string): When | null {
  const v = prop.value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (date || prop.params.VALUE === "DATE") {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    return { allDay: true, day: `${m[1]}-${m[2]}-${m[3]}` };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!t) return null;
  const day = `${t[1]}-${t[2]}-${t[3]}`;
  const minutes = Number(t[4]) * 60 + Number(t[5]);
  const seconds = Number(t[6] ?? 0);
  if (t[7]) return { allDay: false, instant: Date.parse(`${day}T${t[4]}:${t[5]}:${String(seconds).padStart(2, "0")}Z`), zone: "UTC" };
  const zone = resolveZone(prop.params.TZID, defaultZone);
  return { allDay: false, instant: wallToInstant(day, minutes, zone) + seconds * 1000, zone, wall: { day, minutes } };
}

function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, sign, w, d, h, min, s] = m;
  const ms = ((Number(w ?? 0) * 7 + Number(d ?? 0)) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0)) * 1000;
  return sign === "-" ? -ms : ms;
}

type Rule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: number;
  byDay?: { ord: number; wd: number }[];
  byMonthDay?: number[];
  byMonth?: number[];
  wkst: number;
};

const WD: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseRule(value: string, zone: string): Rule | null {
  const parts = Object.fromEntries(value.split(";").map((p) => p.split("=") as [string, string]).map(([k, v]) => [k.toUpperCase(), v]));
  const freq = parts.FREQ as Rule["freq"];
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  const rule: Rule = { freq, interval: Math.max(1, Number(parts.INTERVAL ?? 1) || 1), wkst: WD[parts.WKST ?? "MO"] ?? 1 };
  if (parts.COUNT) rule.count = Math.max(0, Number(parts.COUNT));
  if (parts.UNTIL) {
    const w = parseWhen({ name: "UNTIL", params: {}, value: parts.UNTIL }, zone);
    if (w) rule.until = w.allDay ? wallToInstant(w.day, 1440, zone) - 1 : w.instant;
  }
  if (parts.BYDAY)
    rule.byDay = parts.BYDAY.split(",")
      .map((d) => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ ord: Number(m[1] ?? 0), wd: WD[m[2]!]! }));
  if (parts.BYMONTHDAY) rule.byMonthDay = parts.BYMONTHDAY.split(",").map(Number).filter((n) => n && Math.abs(n) <= 31);
  if (parts.BYMONTH) rule.byMonth = parts.BYMONTH.split(",").map(Number).filter((n) => n >= 1 && n <= 12);
  return rule;
}

const dayParts = (day: Day) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), dim: new Date(Date.UTC(y, m, 0)).getUTCDate() };
};
const dayNumber = (day: Day) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86400000);

function matches(rule: Rule, day: Day, start: Day): boolean {
  const p = dayParts(day);
  const s = dayParts(start);
  if (rule.byMonth && !rule.byMonth.includes(p.m)) return false;
  if (rule.byMonthDay && !rule.byMonthDay.some((n) => (n > 0 ? n === p.d : p.dim + n + 1 === p.d))) return false;
  const nthInMonth = Math.ceil(p.d / 7);
  const nthFromEnd = -Math.ceil((p.dim - p.d + 1) / 7);
  const yearStart = Date.UTC(p.y, 0, 1);
  const dayOfYear = Math.round((Date.UTC(p.y, p.m - 1, p.d) - yearStart) / 86400000) + 1;
  const daysInYear = (Date.UTC(p.y + 1, 0, 1) - yearStart) / 86400000;
  const byDayOk = (useMonth: boolean) =>
    rule.byDay!.some((b) => {
      if (b.wd !== p.wd) return false;
      if (!b.ord) return true;
      if (useMonth) return b.ord > 0 ? b.ord === nthInMonth : b.ord === nthFromEnd;
      return b.ord > 0 ? b.ord === Math.ceil(dayOfYear / 7) : b.ord === -Math.ceil((daysInYear - dayOfYear + 1) / 7);
    });
  switch (rule.freq) {
    case "DAILY":
      if ((dayNumber(day) - dayNumber(start)) % rule.interval) return false;
      return !rule.byDay || byDayOk(true);
    case "WEEKLY": {
      const weekStart = (n: number, wd: number) => n - ((wd - rule.wkst + 7) % 7);
      const weeks = (weekStart(dayNumber(day), p.wd) - weekStart(dayNumber(start), s.wd)) / 7;
      if (weeks % rule.interval) return false;
      return rule.byDay ? rule.byDay.some((b) => b.wd === p.wd) : p.wd === s.wd;
    }
    case "MONTHLY": {
      if (((p.y - s.y) * 12 + (p.m - s.m)) % rule.interval) return false;
      if (rule.byDay) return byDayOk(true);
      if (rule.byMonthDay) return true;
      return p.d === s.d;
    }
    case "YEARLY": {
      if ((p.y - s.y) % rule.interval) return false;
      if (!rule.byMonth && !rule.byMonthDay && !rule.byDay) return p.m === s.m && p.d === s.d;
      if (rule.byDay) return byDayOk(!!rule.byMonth);
      if (!rule.byMonth && rule.byMonthDay) return p.m === s.m;
      if (rule.byMonth && !rule.byMonthDay) return p.d === s.d;
      return true;
    }
  }
}

type RawEvent = {
  uid: string;
  start: When;
  end?: When;
  duration?: number;
  rrule?: string;
  exdates: When[];
  recurrenceId?: When;
  status?: string;
  transp?: string;
  summary?: string;
};

export type ParsedCalendar = { events: BusyInterval[]; truncated: boolean };

const MAX_DAYS_SCANNED = 40 * 366;
const MAX_INSTANCES = 5000;

/**
 * Busy intervals overlapping [from, to). `defaultZone` is used for floating times
 * (and is the calendar's X-WR-TIMEZONE when it gives one).
 */
export function parseIcs(text: string, range: { from: number; to: number }, userZone: string): ParsedCalendar {
  const lines = unfold(text);
  let calZone = userZone;
  const raws: RawEvent[] = [];
  let cur: Partial<RawEvent> & { props?: Prop[] } | null = null;
  let depth = 0; // nested components inside VEVENT (VALARM) are skipped
  for (const line of lines) {
    if (!line) continue;
    const prop = parseLine(line);
    if (!prop) continue;
    if (prop.name === "BEGIN") {
      if (prop.value.toUpperCase() === "VEVENT" && !cur) cur = { props: [] };
      else if (cur) depth++;
      continue;
    }
    if (prop.name === "END") {
      if (cur && depth) depth--;
      else if (cur && prop.value.toUpperCase() === "VEVENT") {
        const ev = finishEvent(cur.props ?? [], calZone);
        if (ev) raws.push(ev);
        cur = null;
      }
      continue;
    }
    if (cur && !depth) cur.props!.push(prop);
    else if (!cur && prop.name === "X-WR-TIMEZONE") calZone = resolveZone(prop.value, userZone);
  }

  const overrides = new Map<string, RawEvent[]>();
  for (const r of raws) if (r.recurrenceId) overrides.set(r.uid, [...(overrides.get(r.uid) ?? []), r]);

  const out: BusyInterval[] = [];
  let truncated = false;
  const keyOf = (w: When) => (w.allDay ? `d:${w.day}` : `t:${w.instant}`);

  for (const r of raws) {
    const lengthMs = spanOf(r);
    const emit = (start: When) => {
      const interval = toInterval(r, start, lengthMs);
      if (interval && interval.end > range.from && interval.start < range.to) out.push(interval);
    };
    if (r.recurrenceId) {
      if (r.status !== "CANCELLED") emit(r.start);
      continue;
    }
    if (!r.rrule) {
      if (r.status !== "CANCELLED") emit(r.start);
      continue;
    }
    const zone = r.start.allDay ? calZone : r.start.zone;
    const rule = parseRule(r.rrule, zone);
    if (!rule) {
      if (r.status !== "CANCELLED") emit(r.start);
      continue;
    }
    if (r.status === "CANCELLED") continue;
    const skip = new Set(r.exdates.map(keyOf));
    for (const o of overrides.get(r.uid) ?? []) skip.add(keyOf(o.recurrenceId!));
    const startDay: Day = r.start.allDay ? r.start.day : (r.start.wall?.day ?? dayOfInstant(r.start.instant, zone));
    const minutes = r.start.allDay ? 0 : (r.start.wall?.minutes ?? minutesOfInstant(r.start.instant, zone));
    let produced = 0;
    // Without COUNT nothing depends on earlier occurrences, so start near the range.
    const nearRange = addDays(dayOfInstant(range.from, zone), -2);
    let day = rule.count === undefined && nearRange > startDay ? nearRange : startDay;
    for (let i = 0; i < MAX_DAYS_SCANNED; i++, day = addDays(day, 1)) {
      if (!matches(rule, day, startDay)) continue;
      const occ: When = r.start.allDay ? { allDay: true, day } : { allDay: false, instant: wallToInstant(day, minutes, zone), zone };
      const at = occ.allDay ? wallToInstant(occ.day, 0, calZone) : occ.instant;
      if (rule.until !== undefined && at > rule.until) break;
      produced++;
      if (rule.count !== undefined && produced > rule.count) break;
      if (at >= range.to) break;
      if (!skip.has(keyOf(occ))) emit(occ);
      if (out.length > MAX_INSTANCES) {
        truncated = true;
        break;
      }
    }
  }
  return { events: out, truncated };

  function toInterval(r: RawEvent, start: When, lengthMs: number): BusyInterval | null {
    if (start.allDay) {
      const days = Math.max(1, Math.round(lengthMs / 86400000));
      const endDay = addDays(start.day, days);
      return {
        start: wallToInstant(start.day, 0, calZone),
        end: wallToInstant(endDay, 0, calZone),
        allDay: true,
        startDay: start.day,
        endDay,
        title: r.summary ? unescapeText(r.summary).slice(0, 60) : undefined,
      };
    }
    if (lengthMs <= 0) return null;
    return { start: start.instant, end: start.instant + lengthMs, tentative: r.status === "TENTATIVE" || undefined, free: r.transp === "TRANSPARENT" || undefined };
  }
}

function spanOf(r: RawEvent): number {
  if (r.duration !== undefined) return r.duration;
  if (r.end) {
    if (r.start.allDay && r.end.allDay) return (dayNumber(r.end.day) - dayNumber(r.start.day)) * 86400000;
    if (!r.start.allDay && !r.end.allDay) return r.end.instant - r.start.instant;
  }
  return r.start.allDay ? 86400000 : 0;
}

function finishEvent(props: Prop[], zone: string): RawEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  const dtstart = get("DTSTART");
  if (!dtstart) return null;
  const start = parseWhen(dtstart, zone);
  if (!start) return null;
  const dtend = get("DTEND");
  const duration = get("DURATION");
  const rid = get("RECURRENCE-ID");
  const exdates: When[] = [];
  for (const p of props.filter((x) => x.name === "EXDATE"))
    for (const v of p.value.split(",")) {
      const w = parseWhen({ ...p, value: v }, start.allDay ? zone : start.zone);
      if (w) exdates.push(w);
    }
  return {
    uid: get("UID")?.value ?? Math.random().toString(36),
    start,
    end: dtend ? (parseWhen(dtend, start.allDay ? zone : start.zone) ?? undefined) : undefined,
    duration: duration ? (parseDuration(duration.value) ?? undefined) : undefined,
    rrule: get("RRULE")?.value,
    exdates,
    recurrenceId: rid ? (parseWhen(rid, start.allDay ? zone : start.zone) ?? undefined) : undefined,
    status: get("STATUS")?.value.toUpperCase(),
    transp: get("TRANSP")?.value.toUpperCase(),
    // Only all-day titles are ever used (the owner's day note); timed titles are not read.
    summary: start.allDay ? get("SUMMARY")?.value : undefined,
  };
}

function dayOfInstant(ms: number, zone: string): Day {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
function minutesOfInstant(ms: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(new Date(ms));
  return Number(parts.find((p) => p.type === "hour")?.value ?? 0) * 60 + Number(parts.find((p) => p.type === "minute")?.value ?? 0);
}
