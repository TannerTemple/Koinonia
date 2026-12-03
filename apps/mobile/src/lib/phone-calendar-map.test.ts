import { describe, expect, it } from "vitest";
import { countedCalendarIds, countsByDefault, meetupCalendar, toBusy } from "./phone-calendar-map";

const cal = (id: string, title: string, extra = {}) => ({ id, title, allowsModifications: true, ...extra });

describe("which calendars count as busy", () => {
  it("all except holidays, birthdays and the Koinonia reminder feed", () => {
    expect(countsByDefault(cal("1", "Work"))).toBe(true);
    expect(countsByDefault(cal("2", "US Holidays"))).toBe(false);
    expect(countsByDefault(cal("3", "Birthdays", { type: "birthdays" }))).toBe(false);
    expect(countsByDefault(cal("4", "Koinonia"))).toBe(false);
    expect(countsByDefault(cal("5", "Contacts' birthdays"))).toBe(false);
  });
  it("the person's own choice wins", () => {
    const list = [cal("w", "Work"), cal("h", "Holidays in United States")];
    expect(countedCalendarIds(list, { overrides: {} })).toEqual(["w"]);
    expect(countedCalendarIds(list, { overrides: { w: false, h: true } })).toEqual(["h"]);
  });
  it("meetups go to the chosen calendar, else the default, never the Koinonia feed", () => {
    const list = [cal("k", "Koinonia"), cal("w", "Work"), cal("h", "Home", { isPrimary: true }), cal("ro", "Shared", { allowsModifications: false })];
    expect(meetupCalendar(list, { overrides: {}, meetupCalendarId: "w" }, "h")?.id).toBe("w");
    expect(meetupCalendar(list, { overrides: {}, meetupCalendarId: "k" }, "k")?.id).toBe("h");
    expect(meetupCalendar(list, { overrides: {}, meetupCalendarId: "ro" }, null)?.id).toBe("h");
  });
});

describe("reading events", () => {
  const counted = new Set(["w"]);
  it("keeps only times; titles only for all-day events", () => {
    const busy = toBusy(
      [
        { calendarId: "w", title: "Therapy with Dr. X", startDate: "2026-12-03T18:00:00Z", endDate: "2026-12-03T19:00:00Z", allDay: false, availability: "busy" },
        { calendarId: "w", title: "Exam", startDate: new Date(2026, 11, 4), endDate: new Date(2026, 11, 4, 23, 59, 59), allDay: true },
        { calendarId: "other", title: "Hidden", startDate: "2026-12-03T18:00:00Z", endDate: "2026-12-03T19:00:00Z", allDay: false },
      ],
      counted,
    );
    expect(busy).toHaveLength(2);
    expect(busy[0]).toEqual({ start: Date.parse("2026-12-03T18:00:00Z"), end: Date.parse("2026-12-03T19:00:00Z"), tentative: undefined, free: undefined });
    expect(JSON.stringify(busy[0])).not.toContain("Therapy");
    expect(busy[1]).toMatchObject({ allDay: true, startDay: "2026-12-04", endDay: "2026-12-05", title: "Exam" });
  });
  it("tentative blocks, free does not, canceled is skipped", () => {
    const base = { calendarId: "w", startDate: "2026-12-03T18:00:00Z", endDate: "2026-12-03T19:00:00Z", allDay: false };
    expect(toBusy([{ ...base, availability: "tentative" }], counted)[0]?.tentative).toBe(true);
    expect(toBusy([{ ...base, availability: "free" }], counted)[0]?.free).toBe(true);
    expect(toBusy([{ ...base, status: "canceled" }], counted)).toEqual([]);
  });
});
