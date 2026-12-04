import type { FastifyInstance } from "fastify";
import { CALENDAR_OAUTH_SCOPES } from "../lib/calendar-oauth";

/** Whether Google / Microsoft calendar sign-in is offered. Off unless CALENDAR_OAUTH_ENABLED. */
export async function calendarOauthRoutes(app: FastifyInstance) {
  const { env } = app.deps;
  app.get("/calendar-oauth", { preHandler: app.authenticate }, async () => ({
    enabled: env.CALENDAR_OAUTH_ENABLED,
    providers: env.CALENDAR_OAUTH_ENABLED ? (Object.keys(CALENDAR_OAUTH_SCOPES) as string[]) : [],
  }));
}
