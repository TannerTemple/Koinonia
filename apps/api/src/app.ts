import { timingSafeEqual } from "node:crypto";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { PrismaClient, User } from "@prisma/client";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type RouteOptions } from "fastify";
import { dayInTimezone } from "@koinonia/shared";
import type { Env } from "./env";
import { hashToken } from "./lib/crypto";
import { forbidden, HttpError, unauthorized } from "./lib/errors";
import { safeError, safeUrl } from "./lib/log";
import { createSentryReporter, noReporter, type ErrorReporter } from "./lib/sentry";
import type { Providers } from "./providers";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { betaRoutes } from "./routes/beta";
import { availabilityRoutes } from "./routes/availability";
import { offerRoutes } from "./routes/offers";
import { calendarLinkRoutes } from "./routes/calendar-link";
import { calendarOauthRoutes } from "./routes/calendar-oauth";
import { safeFetchText, type SafeFetch } from "./lib/safe-fetch";
import { calendarRoutes } from "./routes/calendar";
import { contactRoutes } from "./routes/contacts";
import { exportRoutes } from "./routes/export";
import { feedbackRoutes } from "./routes/feedback";
import { countActions, metricsRoutes } from "./routes/metrics";
import { oauthRoutes } from "./routes/oauth";
import { homeRoutes } from "./routes/home";
import { jobRoutes } from "./routes/jobs";
import { noteRoutes } from "./routes/notes";
import { prayerRoutes } from "./routes/prayer";
import { userRoutes } from "./routes/users";

export const SESSION_DAYS = 30;
/** Changes per minute, per endpoint, per address. Far above what a person does by hand. */
export const WRITE_LIMIT = { max: 60, timeWindow: "1 minute" };
export const SESSION_COOKIE = "koinonia_session";
/** Browsers send this on every call; a cookie is only honoured alongside it (see sessionToken). */
/**
 * The address to rate-limit by. Normally the connection's (after TRUST_PROXY). When the web
 * app forwards a request it sends the visitor's address along with PROXY_SECRET; only with the
 * right secret is that address believed, so nobody else can choose their own.
 */
export function visitorAddress(request: FastifyRequest, secret: string | undefined): string {
  const given = request.headers["x-koinonia-proxy-secret"];
  const claimed = request.headers["x-koinonia-client-ip"];
  if (secret && typeof given === "string" && typeof claimed === "string" && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret)) && /^[0-9a-fA-F:.]{3,45}$/.test(claimed)) {
    return claimed;
  }
  return request.ip;
}

export const CLIENT_HEADER = "x-koinonia-client";

/** Set-Cookie value for the web session: httpOnly so page scripts can never read the token. */
export function sessionCookie(env: Env, token: string | null): string {
  return [
    `${SESSION_COOKIE}=${token ?? ""}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${token ? SESSION_DAYS * 86_400 : 0}`,
    ...(env.NODE_ENV === "production" ? ["Secure"] : []),
    ...(env.COOKIE_DOMAIN ? [`Domain=${env.COOKIE_DOMAIN}`] : []),
  ].join("; ");
}

/**
 * The session token of a request: a bearer header (iOS app), or the web cookie. The cookie
 * only counts together with the custom client header, which another site cannot send without
 * passing our CORS allowlist, so a forged cross-site request never carries a session.
 */
function sessionToken(request: FastifyRequest): { token: string; fromCookie: boolean } | null {
  const header = request.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    return token ? { token, fromCookie: false } : null;
  }
  if (request.headers[CLIENT_HEADER] !== "web") return null;
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE && value.join("=")) return { token: value.join("="), fromCookie: true };
  }
  return null;
}

const DAY_MS = 86_400_000;

export interface AppDeps {
  prisma: PrismaClient;
  providers: Providers;
  env: Env;
  /** Injectable clock so tests can move time. */
  now?: () => Date;
  logger?: boolean;
  /** Where log lines go (default: stdout). Lets tests read what would be logged. */
  logStream?: { write: (line: string) => void };
  /** Called for every route as it is registered, after limits are applied. For tests. */
  onRoute?: (route: RouteOptions) => void;
  /** Where unexpected errors are reported (default: Sentry when SENTRY_DSN is set, else nowhere). */
  reporter?: ErrorReporter;
  rateLimit?: boolean;
  /** How the API calls outside services (sign-in providers). Tests pass a fake. */
  fetch?: typeof fetch;
  /** How calendar links are fetched (SSRF-guarded by default). Tests pass a fake. */
  fetchCalendar?: SafeFetch;
}

export interface AuthContext {
  user: User;
  sessionId: string;
  /** Today's calendar day in the user's timezone. */
  today: string;
}

declare module "fastify" {
  interface FastifyInstance {
    deps: Required<Pick<AppDeps, "prisma" | "providers" | "env" | "now">> & { fetch?: typeof fetch; fetchCalendar: SafeFetch };
    /** Work that continues after a response was sent (emails). */
    background: { track: (work: Promise<unknown>) => void; idle: () => Promise<void> };
    authenticate: (request: FastifyRequest, reply?: FastifyReply) => Promise<void>;
    requireAdmin: (request: FastifyRequest, reply?: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    auth: AuthContext;
  }
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const now = deps.now ?? (() => new Date());
  const hops = deps.env.TRUST_PROXY;
  const reporter = deps.reporter ?? (deps.env.SENTRY_DSN ? createSentryReporter({ dsn: deps.env.SENTRY_DSN, environment: deps.env.NODE_ENV }) : noReporter);
  const app = Fastify({
    logger: deps.logger
      ? {
          level: deps.env.LOG_LEVEL,
          ...(deps.logStream ? { stream: deps.logStream } : {}),
          serializers: {
            // Path only: query strings carry search terms (names, emails, phone numbers).
            req: (req) => ({ method: req.method, url: safeUrl(req.url), remoteAddress: req.ip }),
          },
        }
      : false,
    // A number means "trust that many proxy hops", counted from the API outwards.
    trustProxy: typeof hops === "number" ? (_address: string, hop: number) => hop < hops : hops,
    // The largest legitimate body is a 500-person import (well under this).
    bodyLimit: 512 * 1024,
  });
  app.decorate("deps", { prisma: deps.prisma, providers: deps.providers, env: deps.env, now, fetch: deps.fetch, fetchCalendar: deps.fetchCalendar ?? safeFetchText });
  app.decorateRequest("auth", null as unknown as AuthContext);

  const pending = new Set<Promise<unknown>>();
  app.decorate("background", {
    track: (work: Promise<unknown>) => {
      pending.add(work);
      void work.finally(() => pending.delete(work));
    },
    idle: async () => {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  });
  // Let emails that are mid-send finish before the process exits on a deploy.
  app.addHook("onClose", () => app.background.idle());

  await app.register(helmet);
  await app.register(cors, {
    origin: deps.env.CORS_ORIGINS.split(",").map((o) => o.trim()),
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    // The web app signs in with an httpOnly cookie.
    credentials: true,
    // Let browsers remember the preflight answer for ten minutes.
    maxAge: 600,
    allowedHeaders: ["Content-Type", "Authorization", "X-Koinonia-Client"],
    exposedHeaders: ["X-Total-Count"],
  });
  if (deps.rateLimit ?? true) {
    // Added before the limiter itself, which reads each route's settings as it is registered.
    // Every endpoint that changes something gets its own, tighter limit unless it already
    // declares one (sign-in, sign-up, import and the like are stricter still).
    app.addHook("onRoute", (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      const writes = methods.some((m) => ["POST", "PUT", "PATCH", "DELETE"].includes(m));
      const config = (route.config ?? {}) as { rateLimit?: unknown };
      if (writes && config.rateLimit === undefined) route.config = { ...config, rateLimit: WRITE_LIMIT };
    });
    await app.register(rateLimit, {
      max: 300,
      timeWindow: "1 minute",
      // Hosts poll these constantly; they must never be throttled into "unhealthy".
      allowList: (request) => request.url === "/health" || request.url === "/health/ready",
      // One bucket per visitor: their own address, even when they come through the web app.
      keyGenerator: (request) => visitorAddress(request, deps.env.PROXY_SECRET),
    });
  }

  if (deps.onRoute) app.addHook("onRoute", deps.onRoute);

  app.decorate("authenticate", async (request: FastifyRequest, reply?: FastifyReply) => {
    const found = sessionToken(request);
    if (!found) throw unauthorized();
    const { token, fromCookie } = found;

    const session = await deps.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    const at = now();
    if (!session || session.expiresAt <= at) throw unauthorized("Your session expired. Please sign in again.");
    if (session.user.disabledAt) throw forbidden("This account has been disabled.");

    // Sliding expiry: touch at most once a day to avoid a write on every request.
    if (at.getTime() - session.lastUsedAt.getTime() > DAY_MS) {
      await deps.prisma.session.update({
        where: { id: session.id },
        data: { lastUsedAt: at, expiresAt: new Date(at.getTime() + SESSION_DAYS * DAY_MS) },
      });
      await deps.prisma.user.update({ where: { id: session.userId }, data: { lastSeenAt: at } });
      if (fromCookie) reply?.header("Set-Cookie", sessionCookie(deps.env, token));
    }

    request.auth = {
      user: session.user,
      sessionId: session.id,
      today: dayInTimezone(at, session.user.timezone),
    };
  });

  app.decorate("requireAdmin", async (request: FastifyRequest, reply?: FastifyReply) => {
    await app.authenticate(request, reply);
    if (request.auth.user.role !== "ADMIN") throw forbidden("Admins only.");
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply
        .status(error.status)
        .send({ error: { code: error.code, message: error.message, fields: error.fields } });
    }
    // Prisma: a unique-constraint race is a conflict, a vanished row is a 404 — not a 500.
    const prismaCode = (error as { code?: string }).code;
    if (prismaCode === "P2002") {
      return reply.status(409).send({ error: { code: "CONFLICT", message: "That already exists." } });
    }
    if (prismaCode === "P2025") {
      return reply.status(404).send({ error: { code: "NOT_FOUND", message: "That wasn't found." } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      const code = status === 429 ? "RATE_LIMITED" : "BAD_REQUEST";
      const message = status === 429 ? "Too many requests. Give it a minute." : (error as Error).message;
      return reply.status(status).send({ error: { code, message } });
    }
    // Never the raw error: database errors can quote the values of the failed query.
    request.log.error({ err: safeError(error) }, "request failed");
    reporter.capture(error, { method: request.method, path: request.routeOptions?.url ?? safeUrl(request.url) });
    return reply
      .status(500)
      .send({ error: { code: "INTERNAL", message: "Something went wrong on our side." } });
  });

  // Responses hold personal data: no browser, proxy or CDN may keep a copy.
  app.addHook("onSend", async (request, reply) => {
    if (request.url.startsWith("/v1/") && !reply.hasHeader("Cache-Control")) reply.header("Cache-Control", "no-store");
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: { code: "NOT_FOUND", message: "No such endpoint." } }),
  );

  // Liveness: the process is up. Cheap, touches nothing, safe for frequent polling.
  app.get("/health", { logLevel: "silent" }, async () => ({ ok: true }));

  // Readiness: the API can reach its database. Use this for deploy checks and uptime monitors.
  app.get("/health/ready", { logLevel: "silent" }, async (_request, reply) => {
    try {
      await deps.prisma.$queryRaw`SELECT 1`;
      return { ok: true, database: "up" };
    } catch {
      return reply.status(503).send({ ok: false, database: "down" });
    }
  });

  await app.register(
    async (v1) => {
      countActions(v1);
      await v1.register(authRoutes);
      await v1.register(homeRoutes);
      await v1.register(contactRoutes);
      await v1.register(noteRoutes);
      await v1.register(prayerRoutes);
      await v1.register(userRoutes);
      await v1.register(adminRoutes);
      await v1.register(calendarRoutes);
      await v1.register(jobRoutes);
      await v1.register(exportRoutes);
      await v1.register(feedbackRoutes);
      await v1.register(metricsRoutes);
      await v1.register(betaRoutes);
      await v1.register(oauthRoutes);
      await v1.register(availabilityRoutes);
      await v1.register(offerRoutes);
      await v1.register(calendarLinkRoutes);
      await v1.register(calendarOauthRoutes);
    },
    { prefix: "/v1" },
  );

  return app;
}
