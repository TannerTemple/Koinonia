import { useQuery } from "@tanstack/react-query";
import { busyFromServer, meetupTitle, type MeetupView, type OfferView } from "@koinonia/shared";
import { api } from "@/lib/api";
import { calendarSupport, loadChoices, writeMeetup } from "@/lib/phone-calendar";

export const useOffers = (enabled = true) => useQuery({ queryKey: ["offers"], queryFn: api.offers.list, enabled });
export const useUpcomingMeetups = (enabled = true) => useQuery({ queryKey: ["meetups"], queryFn: () => api.meetups.list(), enabled });

/** Held offers (to other people) and upcoming meetups, as busy intervals for the engine. */
export function useServerBusy(contactId?: string, enabled = true) {
  const offers = useOffers(enabled);
  const meetups = useUpcomingMeetups(enabled);
  return busyFromServer(offers.data ?? [], meetups.data ?? [], Date.now(), contactId);
}

/**
 * Confirm a time: saved in the app first (so it always counts as busy), then written to the
 * person's chosen calendar on the phone. Returns whether the calendar write happened.
 */
export async function confirmMeetup(offer: OfferView, slot: { start: string; end: string }): Promise<{ meetup: MeetupView; inCalendar: boolean }> {
  const meetup = await api.offers.confirm(offer.id, slot);
  let inCalendar = false;
  if (calendarSupport() === "ok") {
    const first = offer.contactName.split(" ")[0] ?? offer.contactName;
    inCalendar = !!(await writeMeetup({ title: meetupTitle(offer.activity, first), start: Date.parse(slot.start), end: Date.parse(slot.end) }, await loadChoices()).catch(() => null));
  }
  return { meetup, inCalendar };
}
