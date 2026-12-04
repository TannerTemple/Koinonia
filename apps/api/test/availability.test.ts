import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AVAILABILITY } from "@koinonia/shared";
import { createTestApp, prisma, resetDb, signUp, type Api, type TestContext } from "./helpers";

let ctx: TestContext;
let api: Api;
beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
  await resetDb();
  api = await signUp(ctx.app);
});
afterAll(async () => {
  await ctx.app.close();
});

describe("availability settings", () => {
  it("starts with the defaults and nothing set up", async () => {
    const res = await api.call("GET", "/me/availability");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ prefs: DEFAULT_AVAILABILITY, setupDone: false, homeNudgeDismissed: false, introDismissed: false });
  });

  it("one-tap setup saves the defaults; later changes are kept", async () => {
    expect((await api.call("PUT", "/me/availability", { setupDone: true })).body.setupDone).toBe(true);
    const prefs = { ...DEFAULT_AVAILABILITY, weekday: { start: 1080, end: 1320 }, bufferMin: 30, days: { "3": null } };
    const res = await api.call("PUT", "/me/availability", { prefs });
    expect(res.body).toMatchObject({ prefs, setupDone: true });
    expect((await api.call("GET", "/me/availability")).body.prefs).toEqual(prefs);
  });

  it("refuses windows off the half hour, unknown options and extra fields", async () => {
    expect((await api.call("PUT", "/me/availability", { prefs: { ...DEFAULT_AVAILABILITY, weekday: { start: 1000, end: 1260 } } })).status).toBe(400);
    expect((await api.call("PUT", "/me/availability", { prefs: { ...DEFAULT_AVAILABILITY, bufferMin: 20 } })).status).toBe(400);
    expect((await api.call("PUT", "/me/availability", { calendarTitles: ["x"] })).status).toBe(400);
  });

  it("is per account, in the export, and gone with the account", async () => {
    await api.call("PUT", "/me/availability", { setupDone: true, homeNudgeDismissed: true });
    const other = await signUp(ctx.app, { email: "other@example.com" });
    expect((await other.call("GET", "/me/availability")).body.setupDone).toBe(false);
    const exported = await api.call("GET", "/me/export");
    expect(exported.body.availability.settings).toMatchObject({ setupDone: true, prefs: DEFAULT_AVAILABILITY });
    await prisma.user.delete({ where: { id: api.userId } });
    expect(await prisma.availabilitySettings.count({ where: { userId: api.userId } })).toBe(0);
  });
});
