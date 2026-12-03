import type { FastifyInstance } from "fastify";
import { DEFAULT_AVAILABILITY, availabilitySettingsUpdateSchema, readPrefs, type AvailabilitySettings } from "@koinonia/shared";
import { parse } from "../lib/errors";

type Row = { prefs: unknown; setupDone: boolean; homeNudgeDismissed: boolean; introDismissed: boolean } | null;

export function toAvailabilitySettings(row: Row): AvailabilitySettings {
  return {
    prefs: row ? readPrefs(row.prefs) : DEFAULT_AVAILABILITY,
    setupDone: row?.setupDone ?? false,
    homeNudgeDismissed: row?.homeNudgeDismissed ?? false,
    introDismissed: row?.introDismissed ?? false,
  };
}

/**
 * "Possible times you're free": the person's windows and rules. No calendar content ever
 * reaches these routes (see docs/AVAILABILITY.md).
 */
export async function availabilityRoutes(app: FastifyInstance) {
  const { prisma } = app.deps;

  app.get("/me/availability", { preHandler: app.authenticate }, async (request): Promise<AvailabilitySettings> => {
    const row = await prisma.availabilitySettings.findUnique({ where: { userId: request.auth.user.id } });
    return toAvailabilitySettings(row);
  });

  app.put("/me/availability", { preHandler: app.authenticate, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request): Promise<AvailabilitySettings> => {
    const input = parse(availabilitySettingsUpdateSchema, request.body);
    const userId = request.auth.user.id;
    const { prefs, ...flags } = input;
    const row = await prisma.availabilitySettings.upsert({
      where: { userId },
      create: { userId, prefs: prefs ?? DEFAULT_AVAILABILITY, ...flags },
      update: { ...(prefs ? { prefs } : {}), ...flags },
    });
    return toAvailabilitySettings(row);
  });
}
