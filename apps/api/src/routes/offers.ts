import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { DEFAULT_AVAILABILITY, confirmOfferSchema, createOfferSchema, readPrefs, type ActivityKey, type MeetupView, type OfferView } from "@koinonia/shared";
import { badRequest, notFound, parse } from "../lib/errors";
import { getOwnedContact } from "../services/contacts";

type IdParams = { Params: { id: string } };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const offerInclude = { slots: { orderBy: { start: "asc" } }, contact: { select: { name: true } } } satisfies Prisma.OfferInclude;
type OfferRow = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;
type MeetupRow = Prisma.MeetupGetPayload<{ include: { contact: { select: { name: true } } } }>;

export function toOffer(o: OfferRow, now: Date): OfferView {
  const status = o.status === "OPEN" && o.expiresAt <= now ? "EXPIRED" : o.status;
  return {
    id: o.id,
    contactId: o.contactId,
    contactName: o.contact.name,
    status,
    activity: (o.activity as ActivityKey | null) ?? null,
    expiresAt: o.expiresAt.toISOString(),
    snoozedUntil: o.snoozedUntil?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
    slots: o.slots.map((s) => ({ start: s.start.toISOString(), end: s.end.toISOString() })),
  };
}

export function toMeetup(m: MeetupRow): MeetupView {
  return {
    id: m.id,
    contactId: m.contactId,
    contactName: m.contact.name,
    start: m.start.toISOString(),
    end: m.end.toISOString(),
    activity: (m.activity as ActivityKey | null) ?? null,
    offerId: m.offerId,
  };
}

/** A time must be in the future (a few minutes' grace), within ~two weeks, and at most a day long. */
function checkSlot(slot: { start: string; end: string }, now: Date, horizonDays: number) {
  const start = new Date(slot.start);
  const end = new Date(slot.end);
  if (end <= start) throw badRequest("A time must end after it starts.");
  if (end.getTime() - start.getTime() > DAY) throw badRequest("A time can be at most a day long.");
  if (end.getTime() < now.getTime() - 5 * 60_000) throw badRequest("That time has already passed.");
  if (start.getTime() > now.getTime() + horizonDays * DAY) throw badRequest("That time is too far ahead.");
  return { start, end };
}

/**
 * Offers (held times) and confirmed meetups. Created only after the person says they sent
 * the message; nothing here holds calendar content, only the times they chose to offer.
 */
export async function offerRoutes(app: FastifyInstance) {
  const { prisma, now } = app.deps;
  app.addHook("preHandler", app.authenticate);
  const limit = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } };

  app.get("/offers", async (request): Promise<OfferView[]> => {
    const rows = await prisma.offer.findMany({
      where: { userId: request.auth.user.id, status: "OPEN", expiresAt: { gt: now() } },
      include: offerInclude,
      orderBy: { createdAt: "desc" },
    });
    return rows.map((o) => toOffer(o, now()));
  });

  app.post<IdParams>("/contacts/:id/offers", limit, async (request, reply): Promise<OfferView> => {
    const input = parse(createOfferSchema, request.body);
    const userId = request.auth.user.id;
    const contact = await getOwnedContact(prisma, userId, request.params.id);
    const at = now();
    const slots = input.slots.map((s) => checkSlot(s, at, 15));
    const settings = await prisma.availabilitySettings.findUnique({ where: { userId } });
    const holdHours = settings ? readPrefs(settings.prefs).holdHours : DEFAULT_AVAILABILITY.holdHours;
    const row = await prisma.$transaction(async (tx) => {
      // A new offer to the same person replaces the old one: one card per person.
      await tx.offer.updateMany({ where: { userId, contactId: contact.id, status: "OPEN" }, data: { status: "EXPIRED", closedAt: at } });
      return tx.offer.create({
        data: { userId, contactId: contact.id, activity: input.activity ?? null, expiresAt: new Date(at.getTime() + holdHours * HOUR), slots: { create: slots } },
        include: offerInclude,
      });
    });
    reply.status(201);
    return toOffer(row, at);
  });

  async function openOffer(userId: string, id: string) {
    const offer = await prisma.offer.findFirst({ where: { id, userId }, include: offerInclude });
    if (!offer) throw notFound("That offer");
    if (offer.status !== "OPEN" || offer.expiresAt <= now()) throw badRequest("That offer is already closed.");
    return offer;
  }

  app.post<IdParams>("/offers/:id/confirm", limit, async (request, reply): Promise<MeetupView> => {
    const input = parse(confirmOfferSchema, request.body);
    const userId = request.auth.user.id;
    const offer = await openOffer(userId, request.params.id);
    const { start, end } = checkSlot(input, now(), 60);
    const meetup = await prisma.$transaction(async (tx) => {
      const claimed = await tx.offer.updateMany({ where: { id: offer.id, status: "OPEN" }, data: { status: "CONFIRMED", closedAt: now() } });
      if (!claimed.count) throw badRequest("That offer is already closed.");
      return tx.meetup.create({
        data: { userId, contactId: offer.contactId, offerId: offer.id, start, end, activity: offer.activity },
        include: { contact: { select: { name: true } } },
      });
    });
    reply.status(201);
    return toMeetup(meetup);
  });

  app.post<IdParams>("/offers/:id/decline", limit, async (request): Promise<OfferView> => {
    const offer = await openOffer(request.auth.user.id, request.params.id);
    const row = await prisma.offer.update({ where: { id: offer.id }, data: { status: "DECLINED", closedAt: now() }, include: offerInclude });
    return toOffer(row, now());
  });

  app.post<IdParams>("/offers/:id/snooze", limit, async (request): Promise<OfferView> => {
    const offer = await openOffer(request.auth.user.id, request.params.id);
    const row = await prisma.offer.update({ where: { id: offer.id }, data: { snoozedUntil: new Date(now().getTime() + DAY) }, include: offerInclude });
    return toOffer(row, now());
  });

  app.get<{ Querystring: { contactId?: string } }>("/meetups", async (request): Promise<MeetupView[]> => {
    const userId = request.auth.user.id;
    const { contactId } = request.query;
    if (contactId) await getOwnedContact(prisma, userId, contactId);
    const rows = await prisma.meetup.findMany({
      where: contactId ? { userId, contactId } : { userId, end: { gt: now() } },
      include: { contact: { select: { name: true } } },
      orderBy: { start: contactId ? "desc" : "asc" },
      take: 200,
    });
    return rows.map(toMeetup);
  });

  app.delete<IdParams>("/meetups/:id", limit, async (request, reply) => {
    const { count } = await prisma.meetup.deleteMany({ where: { id: request.params.id, userId: request.auth.user.id } });
    if (!count) throw notFound("That meetup");
    return reply.status(204).send();
  });
}
