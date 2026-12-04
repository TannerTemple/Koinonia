import { z } from "zod";
import { addDays, isValidTimezone, type Day } from "./dates";

/**
 * "Possible times you're free": a pure engine, shared by the phone, the web app and the API.
 * See docs/AVAILABILITY.md. Nothing here keeps or logs event titles; an all-day title passes
 * through only to become the one-line day note the owner sees.
 */

const MINUTE = 60_000;
const SLOT = 30; // minutes; every block starts and ends on a half hour
export const LOOK_AHEAD_DAYS = 14;
export const VISIBLE_BLOCKS = 6;

/** A window of the day in minutes from midnight. `end` < `start` means it ends after midnight. */
export const timeWindowSchema = z.object({
  start: z.number().int().min(0).max(1440).multipleOf(SLOT),
  end: z.number().int().min(0).max(1440).multipleOf(SLOT),
});
export type TimeWindow = z.infer<typeof timeWindowSchema>;

export const BUFFER_OPTIONS = [0, 15, 30] as const;
export const MIN_BLOCK_OPTIONS = [30, 60, 90] as const;

export const availabilityPrefsSchema = z.object({
  weekday: timeWindowSchema,
  weekend: timeWindowSchema,
  /** Per-day overrides, 0 = Sunday. `null` means "not that day". Missing means use the default. */
  days: z.partialRecord(z.enum(["0", "1", "2", "3", "4", "5", "6"]), timeWindowSchema.nullable()).default({}),
  bufferMin: z.union([z.literal(0), z.literal(15), z.literal(30)]),
  minBlockMin: z.union([z.literal(30), z.literal(60), z.literal(90)]),
  maxPerMessage: z.number().int().min(1).max(3),
  holdHours: z.number().int().min(1).max(168),
});
export type AvailabilityPrefs = z.infer<typeof availabilityPrefsSchema>;

export const DEFAULT_AVAILABILITY: AvailabilityPrefs = {
  weekday: { start: 17 * 60, end: 21 * 60 },
  weekend: { start: 10 * 60, end: 20 * 60 },
  days: {},
  bufferMin: 15,
  minBlockMin: 30,
  maxPerMessage: 3,
  holdHours: 48,
};

/**
 * One calendar event, reduced to what the engine may know. `title` is only read for all-day
 * events (the day note); readers must not fill it in for timed events.
 */
export type BusyInterval = {
  start: number; // epoch ms
  end: number; // epoch ms, exclusive
  allDay?: boolean;
  /** For all-day events: first day and the day after the last (exclusive), as calendars give them. */
  startDay?: Day;
  endDay?: Day;
  tentative?: boolean;
  /** Marked "free" / transparent in the calendar: never blocks. */
  free?: boolean;
  title?: string;
};

export type FreeBlock = { start: number; end: number; day: Day; minutes: number };

export type FreeBlocksResult = {
  /** Longest first, ties by earliest. */
  blocks: FreeBlock[];
  /** One line per day with all-day events, e.g. "All day: Exam". */
  dayNotes: Record<Day, string>;
};

// ---------- time zone arithmetic (no library) ----------

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number; weekday: string };
function wall(ms: number, timeZone: string): Wall {
  const parts = partsFormatter(timeZone).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return { year: +get("year"), month: +get("month"), day: +get("day"), hour: +get("hour") % 24, minute: +get("minute"), weekday: get("weekday") };
}

/** Offset of the zone from UTC at an instant, in ms (positive east of Greenwich). */
export function zoneOffset(ms: number, timeZone: string): number {
  const w = wall(ms, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return asUtc - Math.floor(ms / MINUTE) * MINUTE;
}

/** The instant a wall-clock time happens in a zone. `minutes` may pass 1440 (next day). */
export function wallToInstant(day: Day, minutes: number, timeZone: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const first = guess - zoneOffset(guess, timeZone);
  const second = guess - zoneOffset(first, timeZone);
  return second;
}

/** Round an instant to a half hour of local wall time. */
function roundLocal(ms: number, timeZone: string, dir: "up" | "down"): number {
  const off = zoneOffset(ms, timeZone);
  const local = ms + off;
  const step = SLOT * MINUTE;
  const rounded = dir === "up" ? Math.ceil(local / step) * step : Math.floor(local / step) * step;
  return rounded - zoneOffset(rounded - off, timeZone);
}

export function dayOf(ms: number, timeZone: string): Day {
  const w = wall(ms, timeZone);
  return `${w.year}-${String(w.month).padStart(2, "0")}-${String(w.day).padStart(2, "0")}`;
}

const weekdayOfDay = (day: Day) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** The window for a day: the per-day override if there is one, else weekday / weekend. */
export function windowFor(day: Day, prefs: AvailabilityPrefs): TimeWindow | null {
  const wd = weekdayOfDay(day);
  const override = prefs.days?.[String(wd) as keyof AvailabilityPrefs["days"]];
  if (override !== undefined) return override;
  return wd === 0 || wd === 6 ? prefs.weekend : prefs.weekday;
}

// ---------- the engine ----------

type Span = [number, number];

function merge(spans: Span[]): Span[] {
  const sorted = spans.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: Span[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export type FreeBlocksOptions = {
  timeZone: string;
  /** Held offers and confirmed meetups: always busy, whatever calendar they are in. */
  alsoBusy?: { start: number; end: number }[];
  lookAheadDays?: number;
};

export function computeFreeBlocks(busy: BusyInterval[], prefs: AvailabilityPrefs, now: number, options: FreeBlocksOptions): FreeBlocksResult {
  const timeZone = isValidTimezone(options.timeZone) ? options.timeZone : "UTC";
  const days = options.lookAheadDays ?? LOOK_AHEAD_DAYS;
  const buffer = prefs.bufferMin * MINUTE;
  const minLength = prefs.minBlockMin * MINUTE;
  const earliest = roundLocal(now, timeZone, "up");

  const blocking: Span[] = busy.filter((b) => !b.allDay && !b.free).map((b) => [b.start - buffer, b.end + buffer]);
  for (const b of options.alsoBusy ?? []) blocking.push([b.start - buffer, b.end + buffer]);
  const busySpans = merge(blocking);

  const today = dayOf(now, timeZone);
  const lastDay = addDays(today, days - 1);
  const blocks: FreeBlock[] = [];

  for (let i = 0; i < days; i++) {
    const day = addDays(today, i);
    const w = windowFor(day, prefs);
    if (!w || w.start === w.end) continue;
    const endMinutes = w.end < w.start ? w.end + 1440 : w.end;
    let cursor = Math.max(wallToInstant(day, w.start, timeZone), earliest);
    const windowEnd = wallToInstant(day, endMinutes, timeZone);
    const pieces: Span[] = [];
    for (const [s, e] of busySpans) {
      if (e <= cursor) continue;
      if (s >= windowEnd) break;
      if (s > cursor) pieces.push([cursor, s]);
      cursor = Math.max(cursor, e);
    }
    if (cursor < windowEnd) pieces.push([cursor, windowEnd]);
    for (const [s, e] of pieces) {
      const start = roundLocal(s, timeZone, "up");
      const end = roundLocal(e, timeZone, "down");
      if (end - start >= minLength) blocks.push({ start, end, day, minutes: Math.round((end - start) / MINUTE) });
    }
  }

  blocks.sort((a, b) => b.minutes - a.minutes || a.start - b.start);

  const notes = new Map<Day, string[]>();
  for (const b of busy) {
    if (!b.allDay) continue;
    const first = b.startDay ?? dayOf(b.start, timeZone);
    const after = b.endDay ?? addDays(dayOf(Math.max(b.start, b.end - 1), timeZone), 1);
    for (let d = first < today ? today : first; d < after && d <= lastDay; d = addDays(d, 1)) {
      const list = notes.get(d) ?? [];
      list.push(b.title?.trim() || "event");
      notes.set(d, list);
    }
  }
  const dayNotes: Record<Day, string> = {};
  for (const [d, titles] of notes) dayNotes[d] = `All day: ${titles[0]}${titles.length > 1 ? ` +${titles.length - 1}` : ""}`;

  return { blocks, dayNotes };
}

/** The top `shown` blocks (by length), regrouped by day in time order for display. */
export function groupBlocksByDay(blocks: FreeBlock[], shown: number): { day: Day; blocks: FreeBlock[] }[] {
  const visible = blocks.slice(0, shown).sort((a, b) => a.start - b.start);
  const groups: { day: Day; blocks: FreeBlock[] }[] = [];
  for (const b of visible) {
    const last = groups[groups.length - 1];
    if (last && last.day === b.day) last.blocks.push(b);
    else groups.push({ day: b.day, blocks: [b] });
  }
  return groups;
}

// ---------- words ----------

function clock(w: Wall, withPeriod: boolean): string {
  const h12 = w.hour % 12 === 0 ? 12 : w.hour % 12;
  const mm = w.minute ? `:${String(w.minute).padStart(2, "0")}` : "";
  return `${h12}${mm}${withPeriod ? (w.hour < 12 ? "am" : "pm") : ""}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "6-8pm", "10am-2pm", "11:30am-12pm", "10pm-1am". */
export function formatTimeRange(start: number, end: number, timeZone: string): string {
  const a = wall(start, timeZone);
  const b = wall(end, timeZone);
  const samePeriod = a.hour < 12 === b.hour < 12 && !(b.hour === 0 && b.minute === 0);
  return `${clock(a, !samePeriod)}-${clock(b, true)}`;
}

/**
 * "Thu 6-8pm" within the next six days; "Thu Dec 10 6-8pm" further out, so the same
 * weekday twice in two weeks can't be confused.
 */
export function formatBlock(block: { start: number; end: number }, timeZone: string, now: number): string {
  const a = wall(block.start, timeZone);
  const far = block.start - now > 6 * 24 * 60 * MINUTE;
  const day = far ? `${a.weekday} ${MONTHS[a.month - 1]} ${a.day}` : a.weekday;
  return `${day} ${formatTimeRange(block.start, block.end, timeZone)}`;
}

/** "Today", "Tomorrow" or "Sat, Dec 5": the heading above a day's chips. */
export function formatDayHeading(day: Day, today: Day): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  const d = new Date(`${day}T12:00:00Z`);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "5pm", "9:30am": a window edge in minutes from midnight. */
export function formatMinutes(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return clock({ year: 0, month: 0, day: 0, weekday: "", hour: Math.floor(m / 60), minute: m % 60 }, true);
}

/** Parse "5pm", "5:30 pm", "17:30", "noon" into minutes from midnight, snapped to 30 min. */
export function parseTimeOfDay(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, "").replace(/\./g, "");
  if (t === "noon") return 720;
  if (t === "midnight") return 0;
  const m = /^(\d{1,2})(?::?(\d{2}))?(am|pm|a|p)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (min > 59) return null;
  const period = m[3]?.[0];
  if (period) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (period === "p" ? 12 : 0);
  } else if (h > 24 || (h === 24 && min)) return null;
  const total = h * 60 + min;
  return Math.min(1440, Math.round(total / SLOT) * SLOT);
}

export const ACTIVITIES = [
  { key: "coffee", label: "Coffee", phrase: "want to grab coffee?" },
  { key: "meal", label: "A meal", phrase: "want to get a meal?" },
  { key: "hang", label: "Hang out", phrase: "want to hang out?" },
  { key: "catchup", label: "Quick catch-up before class", phrase: "want to do a quick catch-up before class?" },
] as const;
export type ActivityKey = (typeof ACTIVITIES)[number]["key"];

function joinOr(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

/**
 * The editable draft: "Hi Sam! I'm free Thu 6-8pm or Sat 2-5pm, want to grab coffee?"
 * Built only from what the user picked; nothing comes from notes or the calendar.
 */
export function buildAvailabilityMessage(input: { times: string[]; activity?: ActivityKey | null; name?: string | null }): string {
  const greeting = input.name ? `Hi ${input.name}! ` : "";
  const phrase = ACTIVITIES.find((a) => a.key === input.activity)?.phrase;
  if (!input.times.length) {
    if (!phrase) return greeting.trim();
    return `${greeting}${phrase[0]!.toUpperCase()}${phrase.slice(1)}`;
  }
  const ask = phrase ?? (input.times.length === 1 ? "does that work?" : "do any of those work?");
  return `${greeting}I'm free ${joinOr(input.times)}, ${ask}`;
}

/**
 * A link that opens Messages to one number with the body filled in.
 * iOS wants `sms:NUMBER&body=`; Android wants `sms:NUMBER?body=`.
 */
export function smsLink(phone: string, body: string, platform: "ios" | "android" | "web"): string {
  const number = phone.replace(/[^\d+]/g, "");
  if (!body) return `sms:${number}`;
  const encoded = encodeURIComponent(body);
  return platform === "ios" ? `sms:${number}&body=${encoded}` : `sms:${number}?body=${encoded}`;
}

// ---------- offers and holds ----------

export type OfferStatus = "OPEN" | "CONFIRMED" | "DECLINED" | "EXPIRED";

/** An open offer past its hold window counts as expired, whatever the database says. */
export function effectiveOfferStatus(offer: { status: OfferStatus; expiresAt: number }, now: number): OfferStatus {
  return offer.status === "OPEN" && now >= offer.expiresAt ? "EXPIRED" : offer.status;
}

/** Slots held by open offers to people other than `contactId`: busy for everyone else. */
export function heldSlots<T extends { contactId: string; status: OfferStatus; expiresAt: number; slots: { start: number; end: number }[] }>(
  offers: T[],
  now: number,
  exceptContactId?: string,
): { start: number; end: number; contactId: string }[] {
  return offers
    .filter((o) => effectiveOfferStatus(o, now) === "OPEN" && o.contactId !== exceptContactId)
    .flatMap((o) => o.slots.map((s) => ({ start: s.start, end: s.end, contactId: o.contactId })));
}

// ---------- API contract ----------

export interface AvailabilitySettings {
  prefs: AvailabilityPrefs;
  setupDone: boolean;
  homeNudgeDismissed: boolean;
  introDismissed: boolean;
}

export const availabilitySettingsUpdateSchema = z
  .object({
    prefs: availabilityPrefsSchema.optional(),
    setupDone: z.boolean().optional(),
    homeNudgeDismissed: z.boolean().optional(),
    introDismissed: z.boolean().optional(),
  })
  .strict();
export type AvailabilitySettingsUpdate = z.infer<typeof availabilitySettingsUpdateSchema>;

/** Stored preferences, read forgivingly: anything unreadable falls back to the defaults. */
export function readPrefs(stored: unknown): AvailabilityPrefs {
  const parsed = availabilityPrefsSchema.safeParse(stored);
  return parsed.success ? parsed.data : DEFAULT_AVAILABILITY;
}

// ---------- offers and meetups: API contract ----------

const instant = z.iso.datetime({ offset: true });
export const slotSchema = z.object({ start: instant, end: instant }).strict();
const activityKey = z.enum(["coffee", "meal", "hang", "catchup"]);

export const createOfferSchema = z
  .object({ slots: z.array(slotSchema).min(1).max(3), activity: activityKey.nullish() })
  .strict();
export type CreateOfferInput = z.infer<typeof createOfferSchema>;

/** Confirm one of the offered times, or "Other time": any time the person enters. */
export const confirmOfferSchema = slotSchema;
export type ConfirmOfferInput = z.infer<typeof confirmOfferSchema>;

export interface OfferView {
  id: string;
  contactId: string;
  contactName: string;
  status: OfferStatus;
  activity: ActivityKey | null;
  expiresAt: string;
  snoozedUntil: string | null;
  createdAt: string;
  slots: { start: string; end: string }[];
}

export interface MeetupView {
  id: string;
  contactId: string;
  contactName: string;
  start: string;
  end: string;
  activity: ActivityKey | null;
  offerId: string | null;
}

/** "Coffee with Sam", "Meet Sam": the title written to the person's own calendar. */
export function meetupTitle(activity: ActivityKey | null | undefined, firstName: string): string {
  switch (activity) {
    case "coffee":
      return `Coffee with ${firstName}`;
    case "meal":
      return `Meal with ${firstName}`;
    case "hang":
      return `Hang out with ${firstName}`;
    case "catchup":
      return `Catch-up with ${firstName}`;
    default:
      return `Meet ${firstName}`;
  }
}

/** Upcoming meetups and held offers, as intervals the engine treats as busy. */
export function busyFromServer(
  offers: OfferView[],
  meetups: MeetupView[],
  now: number,
  exceptContactId?: string,
): { alsoBusy: { start: number; end: number }[]; heldElsewhere: { start: number; end: number; name: string }[] } {
  const held = offers
    .filter((o) => effectiveOfferStatus({ status: o.status, expiresAt: Date.parse(o.expiresAt) }, now) === "OPEN" && o.contactId !== exceptContactId)
    .flatMap((o) => o.slots.map((s) => ({ start: Date.parse(s.start), end: Date.parse(s.end), name: o.contactName.split(" ")[0] ?? o.contactName })))
    .filter((s) => s.end > now);
  const meet = meetups.map((m) => ({ start: Date.parse(m.start), end: Date.parse(m.end) })).filter((m) => m.end > now);
  return { alsoBusy: [...held.map(({ start, end }) => ({ start, end })), ...meet], heldElsewhere: held };
}

// ---------- calendar link (ICS): API contract ----------

export const connectCalendarLinkSchema = z.object({ url: z.string().trim().min(10).max(2000) }).strict();

export interface CalendarLinkStatus {
  connected: boolean;
  lastCheckedAt: string | null;
  /** Plain words when the last check failed. */
  lastError: string | null;
}

export interface CalendarLinkBusy {
  /** All-day titles only when just fetched (never stored); timed events never have one. */
  busy: BusyInterval[];
  checkedAt: string;
  fromCache: boolean;
  lastError: string | null;
}
