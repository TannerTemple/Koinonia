import { describe, expect, it } from "vitest";
import { wallToInstant } from "@koinonia/shared";
import { parseIcs, resolveZone } from "../src/lib/ics";

const NY = "America/New_York";
const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...events, "END:VCALENDAR"].join("\r\n");
const ev = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
// Two weeks from Thu 3 Dec 2026.
const range = { from: Date.parse("2026-12-03T00:00:00Z"), to: Date.parse("2026-12-18T00:00:00Z") };
const at = (day: string, hhmm: string, tz = NY) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return wallToInstant(day, h * 60 + m, tz);
};
const starts = (text: string, zone = NY) => parseIcs(text, range, zone).events.map((e) => e.start).sort((a, b) => a - b);

describe("ICS parsing", () => {
  it("reads UTC, TZID and floating times", () => {
    const text = cal(
      ev("UID:a", "DTSTART:20261204T230000Z", "DTEND:20261205T000000Z", "SUMMARY:Secret therapy"),
      ev("UID:b", "DTSTART;TZID=America/Chicago:20261205T090000", "DTEND;TZID=America/Chicago:20261205T100000"),
      ev("UID:c", "DTSTART:20261206T090000", "DURATION:PT1H30M"),
    );
    const out = parseIcs(text, range, NY).events;
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ start: Date.parse("2026-12-04T23:00:00Z"), end: Date.parse("2026-12-05T00:00:00Z"), tentative: undefined, free: undefined });
    expect(out[1]!.start).toBe(at("2026-12-05", "09:00", "America/Chicago"));
    expect(out[2]!.start).toBe(at("2026-12-06", "09:00"));
    expect(out[2]!.end - out[2]!.start).toBe(90 * 60_000);
  });

  it("never carries a timed event's title, description or location", () => {
    const text = cal(ev("UID:a", "DTSTART:20261204T230000Z", "DTEND:20261205T000000Z", "SUMMARY:Secret therapy", "DESCRIPTION:Room 4", "LOCATION:Clinic", "ATTENDEE:mailto:dr@example.com"));
    const json = JSON.stringify(parseIcs(text, range, NY));
    for (const word of ["Secret", "Room", "Clinic", "dr@"]) expect(json).not.toContain(word);
  });

  it("all-day events keep their days and title, and do not need DTEND", () => {
    const out = parseIcs(cal(ev("UID:x", "DTSTART;VALUE=DATE:20261207", "SUMMARY:Exam\\, part 1"), ev("UID:y", "DTSTART;VALUE=DATE:20261210", "DTEND;VALUE=DATE:20261212", "SUMMARY:Trip")), range, NY).events;
    expect(out[0]).toMatchObject({ allDay: true, startDay: "2026-12-07", endDay: "2026-12-08", title: "Exam, part 1" });
    expect(out[1]).toMatchObject({ startDay: "2026-12-10", endDay: "2026-12-12" });
  });

  it("tentative blocks, transparent is free, cancelled is gone", () => {
    const out = parseIcs(
      cal(
        ev("UID:a", "DTSTART:20261204T180000Z", "DTEND:20261204T190000Z", "STATUS:TENTATIVE"),
        ev("UID:b", "DTSTART:20261204T200000Z", "DTEND:20261204T210000Z", "TRANSP:TRANSPARENT"),
        ev("UID:c", "DTSTART:20261204T220000Z", "DTEND:20261204T230000Z", "STATUS:CANCELLED"),
      ),
      range,
      NY,
    ).events;
    expect(out.map((e) => [e.tentative, e.free])).toEqual([
      [true, undefined],
      [undefined, true],
    ]);
  });

  it("unfolds long lines and ignores alarms inside events", () => {
    const text = cal(["BEGIN:VEVENT", "UID:a", "DTSTART;TZID=America/New_Yo", " rk:20261204T180000", "DTEND;TZID=America/New_York:20261204T190000", "BEGIN:VALARM", "TRIGGER:-PT15M", "DTSTART:20200101T000000Z", "END:VALARM", "END:VEVENT"].join("\r\n"));
    expect(starts(text)).toEqual([at("2026-12-04", "18:00")]);
  });

  describe("recurring events", () => {
    it("weekly with BYDAY, from years ago, keeps local time across DST", () => {
      const text = cal(ev("UID:w", "DTSTART;TZID=America/New_York:20240610T183000", "DTEND;TZID=America/New_York:20240610T193000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE"));
      // Dec 2 6:30pm New York ends after midnight UTC, so it overlaps the range too.
      expect(starts(text)).toEqual([at("2026-12-02", "18:30"), at("2026-12-07", "18:30"), at("2026-12-09", "18:30"), at("2026-12-14", "18:30"), at("2026-12-16", "18:30")]);
    });

    it("EXDATE removes one instance; RECURRENCE-ID moves one", () => {
      const text = cal(
        ev("UID:d", "DTSTART;TZID=America/New_York:20261201T080000", "DTEND;TZID=America/New_York:20261201T090000", "RRULE:FREQ=DAILY;COUNT=10", "EXDATE;TZID=America/New_York:20261205T080000,20261206T080000"),
        ev("UID:d", "RECURRENCE-ID;TZID=America/New_York:20261207T080000", "DTSTART;TZID=America/New_York:20261207T120000", "DTEND;TZID=America/New_York:20261207T130000"),
      );
      expect(starts(text)).toEqual([
        at("2026-12-03", "08:00"),
        at("2026-12-04", "08:00"),
        at("2026-12-07", "12:00"),
        at("2026-12-08", "08:00"),
        at("2026-12-09", "08:00"),
        at("2026-12-10", "08:00"),
      ]);
    });

    it("COUNT and UNTIL stop the series", () => {
      const count = cal(ev("UID:c", "DTSTART:20261130T150000Z", "DTEND:20261130T160000Z", "RRULE:FREQ=DAILY;COUNT=5"));
      expect(starts(count)).toHaveLength(2); // Nov 30 - Dec 4, two of them in range
      const until = cal(ev("UID:u", "DTSTART:20261203T150000Z", "DTEND:20261203T160000Z", "RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261209T150000Z"));
      expect(starts(until)).toEqual(["03", "05", "07", "09"].map((d) => Date.parse(`2026-12-${d}T15:00:00Z`)));
    });

    it("monthly by ordinal weekday and by day of month", () => {
      const second = cal(ev("UID:m", "DTSTART;TZID=America/New_York:20260113T190000", "DTEND;TZID=America/New_York:20260113T200000", "RRULE:FREQ=MONTHLY;BYDAY=2TU"));
      expect(starts(second)).toEqual([at("2026-12-08", "19:00")]);
      const last = cal(ev("UID:l", "DTSTART;TZID=America/New_York:20260130T190000", "DTEND;TZID=America/New_York:20260130T200000", "RRULE:FREQ=MONTHLY;BYDAY=-1FR"));
      expect(starts(last, NY)).toEqual([]); // last Friday of December is the 25th, outside the range
      const dom = cal(ev("UID:o", "DTSTART;TZID=America/New_York:20260115T190000", "DTEND;TZID=America/New_York:20260115T200000", "RRULE:FREQ=MONTHLY"));
      expect(starts(dom)).toEqual([at("2026-12-15", "19:00")]);
    });

    it("yearly all-day (a birthday) and every other week", () => {
      const bday = cal(ev("UID:b", "DTSTART;VALUE=DATE:19900905", "RRULE:FREQ=YEARLY", "SUMMARY:Birthday"), ev("UID:b2", "DTSTART;VALUE=DATE:19900910", "RRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=10", "SUMMARY:Ana"));
      const out = parseIcs(bday, range, NY).events;
      expect(out.map((e) => e.startDay)).toEqual(["2026-12-10"]);
      const biweekly = cal(ev("UID:x", "DTSTART;TZID=America/New_York:20261126T170000", "DTEND;TZID=America/New_York:20261126T180000", "RRULE:FREQ=WEEKLY;INTERVAL=2"));
      expect(starts(biweekly)).toEqual([at("2026-12-10", "17:00")]);
    });

    it("a cancelled series produces nothing; malformed lines are skipped", () => {
      const text = cal(ev("UID:z", "DTSTART:20261201T150000Z", "DTEND:20261201T160000Z", "RRULE:FREQ=DAILY", "STATUS:CANCELLED"), ev("UID:bad", "DTSTART:garbage"), "nonsense line");
      expect(parseIcs(text, range, NY).events).toEqual([]);
    });
  });

  it("maps Windows and Mozilla time zone names", () => {
    expect(resolveZone("Pacific Standard Time", "UTC")).toBe("America/Los_Angeles");
    expect(resolveZone("/mozilla.org/20050126_1/Europe/Berlin", "UTC")).toBe("Europe/Berlin");
    expect(resolveZone("Nowhere/Land", "Asia/Tokyo")).toBe("Asia/Tokyo");
  });

  it("is fast on a big calendar", () => {
    const many = Array.from({ length: 400 }, (_, i) => ev(`UID:${i}`, "DTSTART;TZID=America/New_York:20100104T090000", "DTEND;TZID=America/New_York:20100104T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"));
    const t = Date.now();
    const out = parseIcs(cal(...many), range, NY);
    expect(Date.now() - t).toBeLessThan(3000);
    expect(out.events.length).toBe(400 * 11);
  });
});
