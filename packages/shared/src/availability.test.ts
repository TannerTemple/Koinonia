import { describe, expect, it } from "vitest";
import {
  DEFAULT_AVAILABILITY as D,
  availabilityPrefsSchema,
  buildAvailabilityMessage,
  computeFreeBlocks,
  effectiveOfferStatus,
  formatBlock,
  formatDayHeading,
  formatMinutes,
  formatTimeRange,
  groupBlocksByDay,
  heldSlots,
  parseTimeOfDay,
  smsLink,
  wallToInstant,
  type AvailabilityPrefs,
  type BusyInterval,
} from "./availability";

const NY = "America/New_York";
const at = (day: string, hhmm: string, tz = NY) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return wallToInstant(day, h * 60 + m, tz);
};
const ev = (day: string, from: string, to: string, extra: Partial<BusyInterval> = {}, tz = NY): BusyInterval => ({
  start: at(day, from, tz),
  end: at(day, to, tz),
  ...extra,
});
// Thursday 3 Dec 2026, noon in New York.
const NOW = at("2026-12-03", "12:00");
const one = (prefs: Partial<AvailabilityPrefs> = {}) => ({ ...D, ...prefs });
const blocksOn = (r: ReturnType<typeof computeFreeBlocks>, day: string, tz = NY) =>
  r.blocks.filter((b) => b.day === day).sort((a, b) => a.start - b.start).map((b) => formatTimeRange(b.start, b.end, tz));
const run = (busy: BusyInterval[], prefs = one(), now = NOW, tz = NY, extra = {}) => computeFreeBlocks(busy, prefs, now, { timeZone: tz, ...extra });

describe("defaults", () => {
  it("match the product decisions", () => {
    expect(D.weekday).toEqual({ start: 1020, end: 1260 });
    expect(D.weekend).toEqual({ start: 600, end: 1200 });
    expect(D.bufferMin).toBe(15);
    expect(D.minBlockMin).toBe(30);
    expect(D.maxPerMessage).toBe(3);
    expect(D.holdHours).toBe(48);
    expect(availabilityPrefsSchema.parse(D)).toEqual(D);
  });
  it("rejects windows that are not on a half hour", () => {
    expect(availabilityPrefsSchema.safeParse({ ...D, weekday: { start: 1025, end: 1260 } }).success).toBe(false);
  });
});

describe("computeFreeBlocks", () => {
  it("an empty calendar gives the whole window each day for 14 days", () => {
    const r = run([]);
    expect(r.blocks).toHaveLength(14);
    expect(blocksOn(r, "2026-12-03")).toEqual(["5-9pm"]);
    expect(blocksOn(r, "2026-12-05")).toEqual(["10am-8pm"]);
    expect(r.blocks.some((b) => b.day === "2026-12-17")).toBe(false);
  });

  it("splits around an event with 15-minute buffers", () => {
    const r = run([ev("2026-12-03", "18:00", "19:00")]);
    // 5-5:45 is free, but rounds to 5-5:30 (30 min) and 7:15-9 rounds to 7:30-9.
    expect(blocksOn(r, "2026-12-03")).toEqual(["5-5:30pm", "7:30-9pm"]);
  });

  it("measures the minimum block after buffers", () => {
    // A 60-minute gap 6-7pm between events shrinks to 6:15-6:45 with buffers, then to nothing on half hours.
    const busy = [ev("2026-12-03", "17:00", "18:00"), ev("2026-12-03", "19:00", "21:00")];
    expect(blocksOn(run(busy), "2026-12-03")).toEqual([]);
    expect(blocksOn(run(busy, one({ bufferMin: 0 })), "2026-12-03")).toEqual(["6-7pm"]);
    expect(blocksOn(run(busy, one({ bufferMin: 0, minBlockMin: 90 })), "2026-12-03")).toEqual([]);
  });

  it("buffer 30 and minimum 60", () => {
    const busy = [ev("2026-12-03", "17:00", "17:30")];
    expect(blocksOn(run(busy, one({ bufferMin: 30, minBlockMin: 60 })), "2026-12-03")).toEqual(["6-9pm"]);
  });

  it("merges overlapping events", () => {
    const busy = [ev("2026-12-03", "17:00", "18:30"), ev("2026-12-03", "18:00", "19:00"), ev("2026-12-03", "18:15", "18:45")];
    expect(blocksOn(run(busy), "2026-12-03")).toEqual(["7:30-9pm"]);
  });

  it("adjacent events leave no gap between them", () => {
    const busy = [ev("2026-12-03", "17:00", "18:00"), ev("2026-12-03", "18:00", "19:00")];
    expect(blocksOn(run(busy, one({ bufferMin: 0 })), "2026-12-03")).toEqual(["7-9pm"]);
  });

  it("all-day events do not block, and leave one note per day", () => {
    const busy: BusyInterval[] = [
      { start: at("2026-12-04", "00:00"), end: at("2026-12-05", "00:00"), allDay: true, startDay: "2026-12-04", endDay: "2026-12-05", title: "Exam" },
      { start: at("2026-12-04", "00:00"), end: at("2026-12-05", "00:00"), allDay: true, startDay: "2026-12-04", endDay: "2026-12-05", title: "Birthday" },
    ];
    const r = run(busy);
    expect(blocksOn(r, "2026-12-04")).toEqual(["5-9pm"]);
    expect(r.dayNotes).toEqual({ "2026-12-04": "All day: Exam +1" });
  });

  it("a multi-day all-day event notes each day, and untitled ones say 'event'", () => {
    const r = run([{ start: 0, end: 0, allDay: true, startDay: "2026-12-05", endDay: "2026-12-07" }]);
    expect(r.dayNotes).toEqual({ "2026-12-05": "All day: event", "2026-12-06": "All day: event" });
  });

  it("all-day without explicit days is placed in the user's zone", () => {
    const r = run([{ start: at("2026-12-08", "00:00"), end: at("2026-12-09", "00:00"), allDay: true, title: "Trip" }]);
    expect(Object.keys(r.dayNotes)).toEqual(["2026-12-08"]);
  });

  it("tentative events block; events marked free do not", () => {
    const r = run([ev("2026-12-03", "17:00", "21:00", { tentative: true }), ev("2026-12-04", "17:00", "21:00", { free: true })]);
    expect(blocksOn(r, "2026-12-03")).toEqual([]);
    expect(blocksOn(r, "2026-12-04")).toEqual(["5-9pm"]);
  });

  it("never offers past times and starts today at the next half hour", () => {
    const now = at("2026-12-03", "18:07");
    const r = run([], one(), now);
    expect(blocksOn(r, "2026-12-03")).toEqual(["6:30-9pm"]);
    const late = run([], one(), at("2026-12-03", "20:45"));
    expect(blocksOn(late, "2026-12-03")).toEqual([]);
  });

  it("an event that crosses midnight blocks the end of one day and the start of the next window", () => {
    const prefs = one({ weekday: { start: 1200, end: 120 } }); // 8pm-2am
    const busy = [{ start: at("2026-12-03", "23:00"), end: at("2026-12-04", "01:00") }];
    const r = run(busy, prefs);
    expect(blocksOn(r, "2026-12-03")).toEqual(["8-10:30pm", "1:30-2am"]);
  });

  it("a window that crosses midnight ends on the next day", () => {
    const r = run([], one({ weekday: { start: 1320, end: 60 } }));
    const b = r.blocks.find((x) => x.day === "2026-12-03")!;
    expect(b.minutes).toBe(180);
    expect(formatTimeRange(b.start, b.end, NY)).toBe("10pm-1am");
  });

  it("a multi-day timed event blocks every window it covers", () => {
    const r = run([{ start: at("2026-12-04", "08:00"), end: at("2026-12-06", "22:00") }]);
    expect(blocksOn(r, "2026-12-04")).toEqual([]);
    expect(blocksOn(r, "2026-12-05")).toEqual([]);
    expect(blocksOn(r, "2026-12-06")).toEqual([]);
    expect(blocksOn(r, "2026-12-07")).toEqual(["5-9pm"]);
  });

  it("per-day overrides and days switched off", () => {
    const r = run([], one({ days: { "5": null, "4": { start: 1140, end: 1260 } } }));
    expect(blocksOn(r, "2026-12-03")).toEqual(["7-9pm"]); // Thursday override
    expect(blocksOn(r, "2026-12-04")).toEqual([]); // Friday off
  });

  it("held offers and meetups are busy", () => {
    const meetup = { start: at("2026-12-05", "12:00"), end: at("2026-12-05", "14:00") };
    const r = run([], one(), NOW, NY, { alsoBusy: [meetup] });
    expect(blocksOn(r, "2026-12-05")).toEqual(["10-11:30am", "2:30-8pm"]);
  });

  it("ranks longest first, ties by earliest", () => {
    const r = run([ev("2026-12-05", "12:00", "18:00")]);
    const top = r.blocks.slice(0, 3).map((b) => [b.day, b.minutes]);
    expect(top).toEqual([["2026-12-06", 600], ["2026-12-12", 600], ["2026-12-13", 600]]);
    for (let i = 1; i < r.blocks.length; i++) expect(r.blocks[i - 1]!.minutes).toBeGreaterThanOrEqual(r.blocks[i]!.minutes);
  });

  it("caps with 'show more' and regroups by day in time order", () => {
    const r = run([]);
    const groups = groupBlocksByDay(r.blocks, 6);
    expect(groups.flatMap((g) => g.blocks)).toHaveLength(6);
    expect(groups.map((g) => g.day)).toEqual([...groups.map((g) => g.day)].sort());
    expect(groupBlocksByDay(r.blocks, 12).flatMap((g) => g.blocks)).toHaveLength(12);
  });

  describe("daylight saving", () => {
    it("spring forward: a 5-9pm window is still 5-9pm local", () => {
      const now = at("2026-03-07", "09:00");
      const r = run([], one(), now);
      expect(blocksOn(r, "2026-03-08")).toEqual(["10am-8pm"]);
      expect(blocksOn(r, "2026-03-09")).toEqual(["5-9pm"]);
      const sun = r.blocks.find((b) => b.day === "2026-03-08")!;
      expect(sun.minutes).toBe(600);
    });
    it("fall back: a window across 1-2am covers the repeated hour", () => {
      const now = at("2026-10-31", "09:00");
      const r = run([], one({ weekend: { start: 0, end: 180 } }), now);
      const b = r.blocks.find((x) => x.day === "2026-11-01")!;
      expect(b.minutes).toBe(240); // midnight to 3am is four real hours that night
    });
  });

  describe("time zones", () => {
    it("computes windows in the user's zone", () => {
      const tokyoNow = at("2026-12-03", "12:00", "Asia/Tokyo");
      const r = run([], one(), tokyoNow, "Asia/Tokyo");
      expect(blocksOn(r, "2026-12-03", "Asia/Tokyo")).toEqual(["5-9pm"]);
      expect(new Date(r.blocks.find((b) => b.day === "2026-12-03")!.start).toISOString()).toBe("2026-12-03T08:00:00.000Z");
    });
    it("half-hour zones still give half-hour local times", () => {
      const tz = "Asia/Kolkata";
      const r = run([ev("2026-12-03", "17:00", "17:20", {}, tz)], one(), at("2026-12-03", "09:00", tz), tz);
      expect(blocksOn(r, "2026-12-03", tz)).toEqual(["6-9pm"]);
    });
    it("an unknown zone falls back to UTC", () => {
      expect(() => run([], one(), NOW, "Mars/Olympus")).not.toThrow();
    });
  });
});

describe("words", () => {
  it("formats ranges naturally", () => {
    expect(formatTimeRange(at("2026-12-03", "18:00"), at("2026-12-03", "20:00"), NY)).toBe("6-8pm");
    expect(formatTimeRange(at("2026-12-03", "10:00"), at("2026-12-03", "14:00"), NY)).toBe("10am-2pm");
    expect(formatTimeRange(at("2026-12-03", "11:30"), at("2026-12-03", "12:00"), NY)).toBe("11:30am-12pm");
    expect(formatTimeRange(at("2026-12-03", "21:00"), at("2026-12-04", "00:00"), NY)).toBe("9pm-12am");
  });
  it("adds the date for times more than six days away", () => {
    expect(formatBlock({ start: at("2026-12-03", "18:00"), end: at("2026-12-03", "20:00") }, NY, NOW)).toBe("Thu 6-8pm");
    expect(formatBlock({ start: at("2026-12-10", "18:00"), end: at("2026-12-10", "20:00") }, NY, NOW)).toBe("Thu Dec 10 6-8pm");
  });
  it("day headings", () => {
    expect(formatDayHeading("2026-12-03", "2026-12-03")).toBe("Today");
    expect(formatDayHeading("2026-12-04", "2026-12-03")).toBe("Tomorrow");
    expect(formatDayHeading("2026-12-05", "2026-12-03")).toBe("Sat, Dec 5");
  });
  it("window edges and typed times", () => {
    expect(formatMinutes(1020)).toBe("5pm");
    expect(formatMinutes(570)).toBe("9:30am");
    expect(formatMinutes(1440)).toBe("12am");
    expect(parseTimeOfDay("5pm")).toBe(1020);
    expect(parseTimeOfDay("5:30 PM")).toBe(1050);
    expect(parseTimeOfDay("17:30")).toBe(1050);
    expect(parseTimeOfDay("12am")).toBe(0);
    expect(parseTimeOfDay("noon")).toBe(720);
    expect(parseTimeOfDay("5:10pm")).toBe(1020);
    expect(parseTimeOfDay("13pm")).toBeNull();
    expect(parseTimeOfDay("soon")).toBeNull();
  });
  it("builds the sentence from picks only", () => {
    expect(buildAvailabilityMessage({ times: ["Thu 6-8pm", "Sat 2-5pm"], activity: "coffee" })).toBe("I'm free Thu 6-8pm or Sat 2-5pm, want to grab coffee?");
    expect(buildAvailabilityMessage({ times: ["Thu 6-8pm", "Fri 5-7pm", "Sat 2-5pm"], name: "Sam" })).toBe(
      "Hi Sam! I'm free Thu 6-8pm, Fri 5-7pm or Sat 2-5pm, do any of those work?",
    );
    expect(buildAvailabilityMessage({ times: ["Thu 6-8pm"] })).toBe("I'm free Thu 6-8pm, does that work?");
    expect(buildAvailabilityMessage({ times: [], activity: "meal", name: "Sam" })).toBe("Hi Sam! Want to get a meal?");
    expect(buildAvailabilityMessage({ times: [] })).toBe("");
  });
});

describe("smsLink", () => {
  const body = "I'm free Thu 6-8pm & Sat?";
  it("iOS uses &body=", () => {
    expect(smsLink("+1 (312) 555-0112", body, "ios")).toBe(`sms:+13125550112&body=${encodeURIComponent(body)}`);
  });
  it("Android and web use ?body=", () => {
    expect(smsLink("312-555-0112", body, "android")).toBe(`sms:3125550112?body=${encodeURIComponent(body)}`);
    expect(smsLink("312-555-0112", body, "web")).toBe(`sms:3125550112?body=${encodeURIComponent(body)}`);
  });
  it("encodes the ampersand so it can't end the body early", () => {
    expect(smsLink("1", "a&b", "ios")).toBe("sms:1&body=a%26b");
  });
  it("no body, just the number", () => {
    expect(smsLink("312 555 0112", "", "ios")).toBe("sms:3125550112");
  });
});

describe("offers and holds", () => {
  const base = { contactId: "sam", status: "OPEN" as const, expiresAt: NOW + 1000, slots: [{ start: 1, end: 2 }] };
  it("an open offer past its window is expired", () => {
    expect(effectiveOfferStatus(base, NOW)).toBe("OPEN");
    expect(effectiveOfferStatus(base, NOW + 1000)).toBe("EXPIRED");
    expect(effectiveOfferStatus({ ...base, status: "CONFIRMED" }, NOW + 5000)).toBe("CONFIRMED");
  });
  it("held slots are busy for other people only, and released when closed or expired", () => {
    const offers = [base, { ...base, contactId: "ana", status: "DECLINED" as const }, { ...base, contactId: "joe", expiresAt: NOW - 1 }];
    expect(heldSlots(offers, NOW)).toEqual([{ start: 1, end: 2, contactId: "sam" }]);
    expect(heldSlots(offers, NOW, "sam")).toEqual([]);
  });
});
