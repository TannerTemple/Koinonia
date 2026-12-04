"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { VISIBLE_BLOCKS, dayOf, formatBlock, formatDayHeading, formatTimeRange, groupBlocksByDay, meetupTitle, wallToInstant as wallInstant, type FreeBlock, type OfferView } from "@koinonia/shared";
import { useAvailability, useSaveAvailability } from "@/components/availability";
import { checkedAgo, type LinkTimes } from "@/components/calendar-link";
import { Button, Card, errorMessage } from "@/components/ui";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth";
import { cn } from "@/lib/cn";

function Pill({ children, selected, disabled, onClick }: { children: React.ReactNode; selected: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn("min-h-10 rounded-full border px-4 text-sm font-semibold disabled:opacity-45", selected ? "border-primary bg-primary text-on-primary" : "border-border bg-surface hover:bg-primary-soft")}
    >
      {children}
    </button>
  );
}

/** "Possible times" on the web: from the calendar link, chips grouped by day. */
export function PossibleTimesSection({ times, selected, onToggle, max }: { times: LinkTimes; selected: FreeBlock[]; onToggle: (b: FreeBlock) => void; max: number }) {
  const user = useUser();
  const settings = useAvailability();
  const save = useSaveAvailability();
  const [shown, setShown] = useState(VISIBLE_BLOCKS);
  const tz = user.timezone;
  const now = Date.now();
  const today = dayOf(now, tz);
  if (times.state === "loading") return null;
  if (times.state === "not-set-up") {
    if (settings.data?.introDismissed) return null;
    return (
      <Card className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div>
          <p className="font-semibold">Show when I&rsquo;m free</p>
          <p className="text-sm text-muted">See times from your calendar and offer them in one tap.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/settings/availability" className="inline-flex min-h-10 items-center rounded-xl bg-primary px-4 font-semibold text-on-primary">
            Set up
          </Link>
          <Button variant="secondary" onClick={() => save.mutate({ introDismissed: true })}>
            Not now
          </Button>
        </div>
      </Card>
    );
  }
  const gear = (
    <Link href="/settings/availability" className="text-sm font-semibold text-primary" aria-label="Change when you're free">
      ⚙ Settings
    </Link>
  );
  let body: React.ReactNode;
  if (times.state === "no-link")
    body = (
      <p className="text-sm text-muted">
        Add a calendar link in <Link href="/settings/availability" className="font-semibold text-primary">Calendar &amp; availability</Link> to see your free times here. On iPhone, the app can read your calendar directly.
      </p>
    );
  else if (times.state === "error")
    body = (
      <div className="space-y-2">
        <p className="text-sm text-muted">{errorMessage(times.error)}</p>
        <Button variant="secondary" onClick={times.refresh}>Try again</Button>
      </div>
    );
  else if (times.state === "ready") {
    const { blocks, dayNotes } = times.result;
    const groups = groupBlocksByDay(blocks, shown);
    const isSel = (b: FreeBlock) => selected.some((s) => s.start === b.start);
    body = (
      <div className="space-y-4">
        {groups.length === 0 ? <p className="text-sm text-muted">No free times in the next two weeks with your current settings.</p> : null}
        {groups.map((g) => (
          <div key={g.day} className="space-y-1.5">
            <p className="font-semibold">{formatDayHeading(g.day, today)}</p>
            {dayNotes[g.day] ? <p className="truncate text-sm text-muted">{dayNotes[g.day]}</p> : null}
            <div className="flex flex-wrap gap-2">
              {g.blocks.map((b) => (
                <Pill key={b.start} selected={isSel(b)} disabled={!isSel(b) && selected.length >= max} onClick={() => onToggle(b)}>
                  {formatTimeRange(b.start, b.end, tz)}
                </Pill>
              ))}
            </div>
          </div>
        ))}
        {blocks.length > shown ? (
          <button type="button" className="text-sm font-semibold text-primary" onClick={() => setShown((s) => s + VISIBLE_BLOCKS)}>
            Show more
          </button>
        ) : null}
        {times.heldElsewhere.length ? <p className="text-sm text-muted">{times.heldElsewhere.map((h) => `${formatBlock(h, tz, now)} offered to ${h.name}`).join(" · ")}</p> : null}
        {times.lastError ? <p className="text-sm text-danger">{times.lastError}</p> : null}
        <p className="text-sm text-muted">
          {checkedAgo(times.checkedAt, now)}, double-check your calendar. Calendar links can be a little behind.{" "}
          <button type="button" className="font-semibold text-primary" onClick={times.refresh} disabled={times.refreshing}>
            {times.refreshing ? "Checking…" : "Refresh"}
          </button>
        </p>
        <p className="text-sm text-muted">Pick up to {max}.</p>
      </div>
    );
  }
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Possible times</h2>
        {gear}
      </div>
      {body}
    </Card>
  );
}

/** "Did Sam reply?" on the web home page. Meetups confirmed here are saved in the app. */
export function OfferCards() {
  const user = useUser();
  const qc = useQueryClient();
  const offers = useQuery({ queryKey: ["offers"], queryFn: api.offers.list });
  const [other, setOther] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [from, setFrom] = useState("18:00");
  const [until, setUntil] = useState("19:00");
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const now = Date.now();
  const visible = (offers.data ?? []).filter((o) => !o.snoozedUntil || Date.parse(o.snoozedUntil) <= now);
  const act = async (fn: () => Promise<unknown>, message?: string) => {
    setError(null);
    try {
      await fn();
      if (message) setDone(message);
      setOther(null);
      await qc.invalidateQueries();
    } catch (e) {
      setError(e);
    }
  };
  if (!visible.length && !done) return null;
  const confirm = (o: OfferView, slot: { start: string; end: string }) => {
    const first = o.contactName.split(" ")[0] ?? o.contactName;
    void act(() => api.offers.confirm(o.id, slot), `${meetupTitle(o.activity, first)}, ${formatBlock({ start: Date.parse(slot.start), end: Date.parse(slot.end) }, user.timezone, Date.now())}. Add it to your calendar too.`);
  };
  return (
    <div className="space-y-3">
      {done ? (
        <p role="status" className="rounded-xl bg-primary-soft p-3 text-sm font-semibold">
          {done}
        </p>
      ) : null}
      {visible.map((o) => {
        const first = o.contactName.split(" ")[0] ?? o.contactName;
        return (
          <Card key={o.id} className="space-y-3 p-5">
            <p className="text-lg font-bold">Did {first} reply?</p>
            <p className="text-sm text-muted">Tap the time that works to confirm it.</p>
            <div className="flex flex-wrap gap-2">
              {o.slots.map((s) => (
                <Pill key={s.start} selected={false} onClick={() => confirm(o, s)}>
                  {formatBlock({ start: Date.parse(s.start), end: Date.parse(s.end) }, user.timezone, now)}
                </Pill>
              ))}
            </div>
            {other === o.id ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  // Interpreted in the account's time zone.
                  const toIso = (hhmm: string) => {
                    const [h, m] = hhmm.split(":").map(Number) as [number, number];
                    return new Date(wallInstant(day, h * 60 + m, user.timezone)).toISOString();
                  };
                  if (day) confirm(o, { start: toIso(from), end: toIso(until) });
                }}
              >
                <label className="text-sm font-semibold">
                  Day <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} className="block min-h-10 rounded-lg border border-border bg-surface px-2" />
                </label>
                <label className="text-sm font-semibold">
                  From <input type="time" step={1800} required value={from} onChange={(e) => setFrom(e.target.value)} className="block min-h-10 rounded-lg border border-border bg-surface px-2" />
                </label>
                <label className="text-sm font-semibold">
                  Until <input type="time" step={1800} required value={until} onChange={(e) => setUntil(e.target.value)} className="block min-h-10 rounded-lg border border-border bg-surface px-2" />
                </label>
                <Button type="submit">Confirm</Button>
              </form>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setOther(other === o.id ? null : o.id)}>Other time</Button>
              <Button variant="secondary" onClick={() => void act(() => api.offers.decline(o.id))}>Didn&rsquo;t work out</Button>
              <Button variant="ghost" onClick={() => void act(() => api.offers.snooze(o.id))}>Ask me tomorrow</Button>
            </div>
          </Card>
        );
      })}
      {error ? <p className="text-sm text-danger" role="alert">{errorMessage(error)}</p> : null}
    </div>
  );
}

