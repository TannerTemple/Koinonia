import { BRAND, type BusyInterval } from "@koinonia/shared";

/**
 * Pure helpers for the iPhone calendar reader, kept apart from expo-calendar so they can be
 * unit tested. The rule: an event is reduced to start, end, all-day, tentative, free, and the
 * title ONLY for all-day events (shown as "All day: Exam"); everything else is dropped here.
 */

/** The parts of an EventKit calendar we look at. */
export type PhoneCalendarInfo = { id: string; title: string; type?: string; source?: { name?: string; type?: string } | null; allowsModifications?: boolean; isPrimary?: boolean };

/** The parts of an EventKit event we are allowed to read. */
export type PhoneEventInfo = {
  calendarId: string;
  title?: string;
  startDate: string | Date;
  endDate: string | Date;
  allDay: boolean;
  availability?: string;
  status?: string;
};

/**
 * Counted as busy unless the person changes it: everything except holidays, birthdays and
 * Koinonia's own reminder calendar (a subscription named after the app).
 */
export function countsByDefault(cal: PhoneCalendarInfo): boolean {
  if (cal.type === "birthdays") return false;
  const t = cal.title.trim().toLowerCase();
  if (/holiday|feiertag|festivo|férié/.test(t)) return false;
  if (/birthday/.test(t)) return false;
  if (t === BRAND.name.toLowerCase() || t.startsWith(`${BRAND.name.toLowerCase()} `)) return false;
  return true;
}

export type CalendarChoices = { overrides: Record<string, boolean>; meetupCalendarId?: string | null };

export function countedCalendarIds(calendars: PhoneCalendarInfo[], choices: CalendarChoices): string[] {
  return calendars.filter((c) => choices.overrides[c.id] ?? countsByDefault(c)).map((c) => c.id);
}

/** Where confirmed meetups go: the chosen one, else the phone's default, never the Koinonia feed. */
export function meetupCalendar(calendars: PhoneCalendarInfo[], choices: CalendarChoices, defaultId: string | null): PhoneCalendarInfo | null {
  const writable = calendars.filter((c) => c.allowsModifications !== false && c.title.trim().toLowerCase() !== BRAND.name.toLowerCase());
  return writable.find((c) => c.id === choices.meetupCalendarId) ?? writable.find((c) => c.id === defaultId) ?? writable.find((c) => c.isPrimary) ?? writable[0] ?? null;
}

const toDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function toBusy(events: PhoneEventInfo[], counted: Set<string>): BusyInterval[] {
  const out: BusyInterval[] = [];
  for (const e of events) {
    if (!counted.has(e.calendarId) || e.status === "canceled") continue;
    const start = new Date(e.startDate);
    const end = new Date(e.endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (e.allDay) {
      // EventKit gives all-day events as local midnights; the last day is the end's day
      // (EventKit's end is 23:59:59 of the last day) so the day after is exclusive.
      const lastDay = new Date(end.getTime() - 1);
      const after = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1);
      out.push({ start: start.getTime(), end: end.getTime(), allDay: true, startDay: toDay(start), endDay: toDay(after), title: e.title });
    } else {
      out.push({
        start: start.getTime(),
        end: end.getTime(),
        tentative: e.availability === "tentative" || e.status === "tentative" || undefined,
        free: e.availability === "free" || undefined,
      });
    }
  }
  return out;
}
