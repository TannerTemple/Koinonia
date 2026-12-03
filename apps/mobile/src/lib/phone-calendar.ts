import * as Calendar from "expo-calendar/legacy";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";
import { LOOK_AHEAD_DAYS, type BusyInterval } from "@koinonia/shared";
import { kv } from "@/lib/storage";
import { countedCalendarIds, meetupCalendar, toBusy, type CalendarChoices, type PhoneCalendarInfo } from "@/lib/phone-calendar-map";

/**
 * Reads the iPhone calendar on the phone (EventKit, through expo-calendar). Nothing read here
 * is sent to the server, saved, or logged: events become busy intervals in memory at once.
 */

export type CalendarSupport = "ok" | "web" | "expo-go";

/** Expo Go and the browser preview can't read the calendar with the app's own permission text. */
export function calendarSupport(): CalendarSupport {
  if (Platform.OS === "web") return "web";
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return "expo-go";
  return "ok";
}

export const SUPPORT_MESSAGE: Record<Exclude<CalendarSupport, "ok">, string> = {
  web: "Your phone's calendar can only be read in the iPhone app. On the web, add a calendar link in Settings > Calendar & availability.",
  "expo-go": "Reading your calendar needs the full app (a development or TestFlight build), not Expo Go. Everything else works.",
};

const CHOICES_KEY = "availability.calendars";

export async function loadChoices(): Promise<CalendarChoices> {
  try {
    const raw = await kv.get(CHOICES_KEY);
    const parsed = raw ? (JSON.parse(raw) as CalendarChoices) : null;
    return { overrides: parsed?.overrides ?? {}, meetupCalendarId: parsed?.meetupCalendarId ?? null };
  } catch {
    return { overrides: {} };
  }
}
export const saveChoices = (choices: CalendarChoices) => kv.set(CHOICES_KEY, JSON.stringify(choices));
export const clearChoices = () => kv.remove(CHOICES_KEY);

export type PermissionState = "granted" | "denied" | "undetermined";

export async function permissionState(): Promise<PermissionState> {
  if (calendarSupport() !== "ok") return "denied";
  const res = await Calendar.getCalendarPermissionsAsync();
  return res.granted ? "granted" : res.canAskAgain ? "undetermined" : "denied";
}

export async function askPermission(): Promise<PermissionState> {
  const res = await Calendar.requestCalendarPermissionsAsync();
  return res.granted ? "granted" : res.canAskAgain ? "undetermined" : "denied";
}

export async function listCalendars(): Promise<PhoneCalendarInfo[]> {
  const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  return cals.map((c) => ({ id: c.id, title: c.title, type: c.type, source: { name: c.source?.name, type: c.source?.type }, allowsModifications: c.allowsModifications, isPrimary: c.isPrimary }));
}

/** Busy intervals for the next two weeks from the counted calendars. */
export async function readBusy(choices: CalendarChoices, now = new Date()): Promise<BusyInterval[]> {
  const calendars = await listCalendars();
  const ids = countedCalendarIds(calendars, choices);
  if (!ids.length) return [];
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + LOOK_AHEAD_DAYS + 1);
  const events = await Calendar.getEventsAsync(ids, from, to);
  // Map straight away: only start, end, all-day, availability and an all-day title survive.
  return toBusy(
    events.map((e) => ({ calendarId: e.calendarId, title: e.allDay ? e.title : undefined, startDate: e.startDate, endDate: e.endDate, allDay: e.allDay, availability: e.availability, status: e.status })),
    new Set(ids),
  );
}

/** Writes a confirmed meetup to the chosen calendar. Returns the event id, or null. */
export async function writeMeetup(input: { title: string; start: number; end: number }, choices: CalendarChoices): Promise<string | null> {
  if (calendarSupport() !== "ok" || (await permissionState()) !== "granted") return null;
  const calendars = await listCalendars();
  let defaultId: string | null = null;
  if (Platform.OS === "ios") defaultId = await Calendar.getDefaultCalendarAsync().then((c) => c.id).catch(() => null);
  const target = meetupCalendar(calendars, choices, defaultId);
  if (!target) return null;
  return Calendar.createEventAsync(target.id, { title: input.title, startDate: new Date(input.start), endDate: new Date(input.end), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
}
