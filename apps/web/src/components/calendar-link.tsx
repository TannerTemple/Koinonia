"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { busyFromServer, computeFreeBlocks, type FreeBlocksResult } from "@koinonia/shared";
import { useAvailability } from "@/components/availability";
import { Button, Disclosure, FormError, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth";

export const useCalendarLink = () => useQuery({ queryKey: ["calendarLink"], queryFn: api.calendarLink.status });

export function checkedAgo(iso: string, now = Date.now()): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (min < 1) return "Checked just now";
  if (min < 60) return `Checked ${min} min ago`;
  const h = Math.floor(min / 60);
  return `Checked ${h} hour${h === 1 ? "" : "s"} ago`;
}

const STEPS = [
  {
    name: "Google Calendar",
    steps: "On a computer, open Google Calendar, then Settings (the gear). Under “Settings for my calendars” pick your calendar, open “Integrate calendar” and copy “Secret address in iCal format”. Treat it like a password; “Reset” there turns the old link off.",
  },
  {
    name: "Outlook",
    steps: "In Outlook on the web: Settings, Calendar, Shared calendars. Under “Publish a calendar” choose your calendar and “Can view when I'm busy”, select Publish, and copy the ICS link (not the HTML one). “Unpublish” there turns it off.",
  },
  {
    name: "iCloud",
    steps: "On iCloud.com, open Calendar, select the calendar's sharing button, turn on “Public Calendar” and copy the link (on iPhone: Calendars, the info button, Public Calendar, Share Link). Anyone with that link can see the events, so keep it to yourself.",
  },
];

/** Settings: paste a calendar link, see when it was checked, refresh, remove. */
export function CalendarLinkSettings() {
  const qc = useQueryClient();
  const status = useCalendarLink();
  const [url, setUrl] = useState("");
  const [help, setHelp] = useState(false);
  const connect = useMutation({
    mutationFn: (u: string) => api.calendarLink.connect(u),
    onSuccess: (busy) => {
      setUrl("");
      qc.setQueryData(["calendarLinkBusy"], busy);
      void qc.invalidateQueries({ queryKey: ["calendarLink"] });
    },
  });
  const refresh = useMutation({
    mutationFn: () => api.calendarLink.busy(true),
    onSuccess: (busy) => {
      qc.setQueryData(["calendarLinkBusy"], busy);
      void qc.invalidateQueries({ queryKey: ["calendarLink"] });
    },
  });
  const remove = useMutation({
    mutationFn: api.calendarLink.remove,
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["calendarLinkBusy"] });
      void qc.invalidateQueries({ queryKey: ["calendarLink"] });
    },
  });
  const s = status.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Paste a private link to your calendar and the app reads only when you&rsquo;re busy. The link is stored encrypted, event names are never saved, and busy times are kept for 15
        minutes at most. Calendars update these links on their own schedule, so the times can be a little out of date: always double-check.
      </p>
      {s?.connected ? (
        <div className="space-y-3">
          <p className="font-semibold">
            Connected. {s.lastCheckedAt ? `${checkedAgo(s.lastCheckedAt)}.` : ""}
          </p>
          {s.lastError ? <p className="text-sm text-danger" role="status">{s.lastError}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={refresh.isPending} onClick={() => refresh.mutate()}>
              Check now
            </Button>
            <Button
              variant="secondary"
              loading={remove.isPending}
              onClick={() => {
                if (window.confirm("Remove the calendar link? The link and everything read from it are deleted.")) remove.mutate();
              }}
            >
              Remove
            </Button>
          </div>
          <FormError error={refresh.error ?? remove.error} />
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) connect.mutate(url.trim());
          }}
        >
          <label className="block text-sm font-semibold" htmlFor="calendar-link">
            Calendar link (https:// or webcal://)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input id="calendar-link" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" />
            <Button type="submit" loading={connect.isPending} disabled={!url.trim()}>
              Connect
            </Button>
          </div>
          <FormError error={connect.error} />
        </form>
      )}
      <Disclosure label="Where do I find my link?" open={help} onToggle={() => setHelp((h) => !h)}>
        <ul className="space-y-3 text-sm">
          {STEPS.map((x) => (
            <li key={x.name}>
              <span className="font-semibold">{x.name}.</span> {x.steps}
            </li>
          ))}
        </ul>
      </Disclosure>
    </div>
  );
}

export type LinkTimes =
  | { state: "loading" | "not-set-up" | "no-link" }
  | { state: "error"; error: unknown; refresh: () => void }
  | { state: "ready"; result: FreeBlocksResult; checkedAt: string; lastError: string | null; refresh: () => void; refreshing: boolean; heldElsewhere: { start: number; end: number; name: string }[] };

/** Free times from the calendar link, minus holds for other people and meetups. */
export function useLinkTimes(contactId?: string): LinkTimes {
  const user = useUser();
  const settings = useAvailability();
  const status = useCalendarLink();
  const qc = useQueryClient();
  const on = !!settings.data?.setupDone && !!status.data?.connected;
  const busy = useQuery({ queryKey: ["calendarLinkBusy"], queryFn: () => api.calendarLink.busy(), enabled: on, staleTime: 5 * 60_000 });
  const offers = useQuery({ queryKey: ["offers"], queryFn: api.offers.list, enabled: on });
  const meetups = useQuery({ queryKey: ["meetups"], queryFn: () => api.meetups.list(), enabled: on });
  if (settings.isPending || status.isPending) return { state: "loading" };
  if (!settings.data?.setupDone) return { state: "not-set-up" };
  if (!status.data?.connected) return { state: "no-link" };
  const refresh = () => void api.calendarLink.busy(true).then((b) => qc.setQueryData(["calendarLinkBusy"], b)).catch(() => busy.refetch());
  if (busy.error) return { state: "error", error: busy.error, refresh };
  if (!busy.data) return { state: "loading" };
  const server = busyFromServer(offers.data ?? [], meetups.data ?? [], Date.now(), contactId);
  const result = computeFreeBlocks(busy.data.busy, settings.data.prefs, Date.now(), { timeZone: user.timezone, alsoBusy: server.alsoBusy });
  return { state: "ready", result, checkedAt: busy.data.checkedAt, lastError: busy.data.lastError, refresh, refreshing: busy.isFetching, heldElsewhere: server.heldElsewhere };
}
