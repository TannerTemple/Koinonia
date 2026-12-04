import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AVAILABILITY, busyFromServer, computeFreeBlocks, type MeetupView, type OfferView } from "@koinonia/shared";
import { NOW, createTestApp, prisma, resetDb, signUp, type Api, type TestContext } from "./helpers";

let ctx: TestContext;
let api: Api;
let sam: string;
let ana: string;
beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
  await resetDb();
  ctx.setNow(NOW);
  api = await signUp(ctx.app);
  sam = (await api.call("POST", "/contacts", { name: "Sam Lee", cadenceDays: 7, phone: "3125550112" })).body.id;
  ana = (await api.call("POST", "/contacts", { name: "Ana Ruiz", cadenceDays: 7 })).body.id;
});
afterAll(async () => {
  await ctx.app.close();
});

// NOW is 2026-11-12T12:00Z.
const slot = (day: number, fromH: number, toH: number) => ({ start: `2026-11-${String(day).padStart(2, "0")}T${String(fromH).padStart(2, "0")}:00:00Z`, end: `2026-11-${String(day).padStart(2, "0")}T${String(toH).padStart(2, "0")}:00:00Z` });

describe("offers and holds", () => {
  it("creates a hold for 48 hours by default, listed with the person's name", async () => {
    const res = await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20), slot(14, 14, 17)], activity: "coffee" });
    expect(res.status).toBe(201);
    const offer = res.body as OfferView;
    expect(offer).toMatchObject({ contactName: "Sam Lee", status: "OPEN", activity: "coffee", expiresAt: "2026-11-14T12:00:00.000Z" });
    expect(offer.slots).toHaveLength(2);
    expect((await api.call("GET", "/offers")).body).toHaveLength(1);
  });

  it("uses the person's hold setting", async () => {
    await api.call("PUT", "/me/availability", { prefs: { ...DEFAULT_AVAILABILITY, holdHours: 24 } });
    const offer = (await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] })).body as OfferView;
    expect(offer.expiresAt).toBe("2026-11-13T12:00:00.000Z");
  });

  it("refuses past, backwards, too long, too far, too many and someone else's person", async () => {
    const bad = [
      { slots: [slot(11, 18, 20)] },
      { slots: [slot(13, 20, 18)] },
      { slots: [{ start: "2026-11-13T00:00:00Z", end: "2026-11-14T06:00:00Z" }] },
      { slots: [{ start: "2026-12-10T18:00:00Z", end: "2026-12-10T19:00:00Z" }] },
      { slots: [slot(13, 1, 2), slot(13, 3, 4), slot(13, 5, 6), slot(13, 7, 8)] },
      { slots: [] },
      { slots: [slot(13, 18, 20)], title: "Dinner at Joe's" },
    ];
    for (const body of bad) expect((await api.call("POST", `/contacts/${sam}/offers`, body)).status).toBe(400);
    const other = await signUp(ctx.app, { email: "other@example.com" });
    expect((await other.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] })).status).toBe(404);
    expect((await other.call("GET", "/offers")).body).toEqual([]);
  });

  it("held times are busy for other people only, and show who they were offered to", async () => {
    await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] });
    const offers = (await api.call("GET", "/offers")).body as OfferView[];
    const now = Date.parse(NOW);
    const forAna = busyFromServer(offers, [], now, ana);
    expect(forAna.heldElsewhere).toEqual([{ start: Date.parse("2026-11-13T18:00:00Z"), end: Date.parse("2026-11-13T20:00:00Z"), name: "Sam" }]);
    const forSam = busyFromServer(offers, [], now, sam);
    expect(forSam.alsoBusy).toEqual([]);
    const prefs = { ...DEFAULT_AVAILABILITY, weekday: { start: 1080, end: 1200 }, bufferMin: 0 as const };
    const blocks = computeFreeBlocks([], prefs, now, { timeZone: "UTC", alsoBusy: forAna.alsoBusy }).blocks;
    expect(blocks.some((b) => b.day === "2026-11-13")).toBe(false);
  });

  it("a new offer to the same person replaces the old one", async () => {
    await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] });
    await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(16, 18, 20)] });
    const offers = (await api.call("GET", "/offers")).body as OfferView[];
    expect(offers).toHaveLength(1);
    expect(offers[0]!.slots[0]!.start).toBe("2026-11-16T18:00:00.000Z");
  });

  it("expires after the hold window and releases the times", async () => {
    const offer = (await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] })).body as OfferView;
    ctx.setNow("2026-11-14T12:00:00Z");
    expect((await api.call("GET", "/offers")).body).toEqual([]);
    expect((await api.call("POST", `/offers/${offer.id}/confirm`, slot(15, 18, 20))).status).toBe(400);
  });

  it("decline releases the hold; snooze keeps it", async () => {
    const a = (await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] })).body as OfferView;
    const snoozed = (await api.call("POST", `/offers/${a.id}/snooze`)).body as OfferView;
    expect(snoozed.snoozedUntil).toBe("2026-11-13T12:00:00.000Z");
    expect((await api.call("GET", "/offers")).body).toHaveLength(1);
    expect((await api.call("POST", `/offers/${a.id}/decline`)).body.status).toBe("DECLINED");
    expect((await api.call("GET", "/offers")).body).toEqual([]);
    expect((await api.call("POST", `/offers/${a.id}/decline`)).status).toBe(400);
  });
});

describe("confirming a meetup", () => {
  it("tapping an offered time confirms it; the meetup is busy and in the person's history", async () => {
    const offer = (await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)], activity: "meal" })).body as OfferView;
    const res = await api.call("POST", `/offers/${offer.id}/confirm`, offer.slots[0]);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ contactId: sam, contactName: "Sam Lee", activity: "meal", start: "2026-11-13T18:00:00.000Z", offerId: offer.id });
    expect((await api.call("GET", "/offers")).body).toEqual([]);
    expect((await api.call("POST", `/offers/${offer.id}/confirm`, offer.slots[0])).status).toBe(400);

    const upcoming = (await api.call("GET", "/meetups")).body as MeetupView[];
    expect(upcoming).toHaveLength(1);
    expect(((await api.call("GET", `/meetups?contactId=${sam}`)).body as MeetupView[])[0]!.id).toBe(upcoming[0]!.id);
    expect((await api.call("GET", `/meetups?contactId=${ana}`)).body).toEqual([]);

    // Meetups always block, for everyone including Sam.
    const { alsoBusy } = busyFromServer([], upcoming, Date.parse(NOW), sam);
    const prefs = { ...DEFAULT_AVAILABILITY, weekday: { start: 1080, end: 1200 }, bufferMin: 0 as const };
    expect(computeFreeBlocks([], prefs, Date.parse(NOW), { timeZone: "UTC", alsoBusy }).blocks.some((b) => b.day === "2026-11-13")).toBe(false);
  });

  it("'Other time' confirms a time that was not offered", async () => {
    const offer = (await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] })).body as OfferView;
    const res = await api.call("POST", `/offers/${offer.id}/confirm`, slot(20, 9, 10));
    expect(res.body.start).toBe("2026-11-20T09:00:00.000Z");
  });

  it("meetups can be removed, are in the export, and go with the person or the account", async () => {
    const offer = (await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(13, 18, 20)] })).body as OfferView;
    const meetup = (await api.call("POST", `/offers/${offer.id}/confirm`, offer.slots[0])).body as MeetupView;
    const exported = (await api.call("GET", "/me/export")).body;
    expect(exported.availability.meetups).toHaveLength(1);
    expect(exported.availability.offers).toHaveLength(1);
    const other = await signUp(ctx.app, { email: "x@example.com" });
    expect((await other.call("DELETE", `/meetups/${meetup.id}`)).status).toBe(404);
    expect((await api.call("DELETE", `/meetups/${meetup.id}`)).status).toBe(204);

    await api.call("POST", `/contacts/${sam}/offers`, { slots: [slot(14, 18, 20)] });
    await api.call("DELETE", `/contacts/${sam}`);
    expect(await prisma.offer.count({ where: { userId: api.userId } })).toBe(0);
    await api.call("POST", `/contacts/${ana}/offers`, { slots: [slot(14, 18, 20)] });
    await prisma.user.delete({ where: { id: api.userId } });
    expect(await prisma.offer.count()).toBe(0);
    expect(await prisma.offerSlot.count()).toBe(0);
    expect(await prisma.meetup.count()).toBe(0);
  });
});
