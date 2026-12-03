# Availability: "Possible times you're free"

Product decisions live in [AVAILABILITY_DECISIONS.md](AVAILABILITY_DECISIONS.md) and win over this
file. This file is the engineering design. Deviations are numbered in [DECISIONS.md](DECISIONS.md).

## What the user sees

1. On a person with a phone number, **Find a time** opens the message screen ("Text Sam").
2. If no calendar is connected, it is a plain message box with activity chips and Send. Nothing
   else changes anywhere in the app.
3. First time: one card, "Show when I'm free", opens the setup sheet. After setup the
   **Possible times** section shows chips grouped by day ("Thu 6-8pm"), a one-line note for all-day
   events ("All day: Exam"), "Checked 5 min ago, double-check your calendar", refresh, and a gear.
4. Tapping up to 3 chips (the user's "times per message" setting) writes a natural sentence into
   an editable draft: "Hi Sam! I'm free Thu 6-8pm or Sat 2-5pm, want to grab coffee?"
5. **Send** opens Messages with the number and body filled in. On return: "Sent to Sam?" yes / no.
6. Yes: the reach-out is logged and the offered times are held for 48 hours. Home shows
   "Did Sam reply?" with the times, "Other time" and "Didn't work out".
7. Tapping a time confirms a meetup: stored in the app, written to the chosen calendar on iPhone,
   shown in Sam's history, and always busy from then on.

## Pieces

| Piece | Where | Notes |
| --- | --- | --- |
| `computeFreeBlocks(busy, prefs, now, opts)` | `packages/shared/src/availability.ts` | Pure, no I/O, unit tested. Also formatting ("Thu 6-8pm"), the sentence builder and the `sms:` link |
| Preferences | `AvailabilitySettings` row per user (API) | Windows, buffer, min block, times per message, hold hours, setup done, nudge dismissed. Same on web and phone |
| Which phone calendars count as busy, and where meetups are written | On the phone only | EventKit calendar ids are per device, so they never leave it |
| iPhone busy times | `expo-calendar`, read on the device | Only start, end, availability, all-day flag, all-day title (held in memory for the note) |
| Calendar link busy times | API fetches the ICS URL | URL encrypted at rest; only busy intervals cached (15 min TTL); no titles stored |
| Offers and holds | `Offer` + `OfferSlot` (API) | Created only after "Sent to Sam? Yes" |
| Meetups | `Meetup` (API) | Always busy; in history, export, deletion |

## The engine

Input: busy intervals `{ start, end, allDay?, tentative?, free?, title? }` (epoch ms), preferences,
`now`, the IANA time zone, and optional extra busy intervals (held times, meetups).

1. For each of the next 14 days (starting today in the user's zone), build the day's window in
   wall-clock time (weekday or weekend window, or the per-day override) and convert it to instants
   with the zone, so DST days are 23 or 25 hours and a 5-9pm window is always 5-9pm local.
2. A window whose end is at or before its start crosses midnight (for example 8pm-1am): it ends on
   the next day.
3. Busy set = timed events that are not marked free + tentative events + held slots + meetups.
   All-day events never block; they produce a day note instead. Events marked "free"
   (availability = free / TRANSP:TRANSPARENT) do not block.
4. Each busy interval is widened by the buffer on both sides, then all are merged (overlapping or
   touching intervals become one).
5. Free = window minus busy, clipped so nothing starts before `now` (rounded up to the next 30 min,
   so "6:07pm" is never offered).
6. Blocks start and end on 30-minute boundaries (start rounded up, end rounded down) so chips read
   naturally. Blocks shorter than the minimum length after buffers and rounding are dropped.
7. Ranking: longest first, ties by earliest start. The UI shows the top 6 and "Show more".
   The day grouping in the UI re-sorts the visible ones by time.

All-day day notes: one line per day; if several all-day events, "All day: Exam +1".

## Privacy rules (engineering form)

- Event titles, descriptions, attendees and locations are never written to the database, logs,
  Sentry, analytics or drafts. The iPhone reader maps each event to
  `{ start, end, allDay, tentative, free, title only if allDay }` immediately and drops the rest.
- All-day titles exist in memory on the device, or in a single API response to the owner for the
  calendar-link source, and nowhere else.
- The API's log scrubber and Sentry hook never see an ICS body: the fetcher parses in memory and
  errors carry a short code ("timeout", "too_large", "blocked_address"), never the content or URL.
- The calendar link is stored encrypted (AES-256-GCM, key from `CALENDAR_LINK_KEY`, or derived from
  the session secret in development) and is never returned after it is saved; only "Connected,
  last checked ...".
- Disconnect deletes the link and its cache. Account deletion cascades to settings, link, cache,
  offers, holds and meetups. Export includes settings, offers and meetups (never the link).
- The draft message is kept like other drafts (on the device) because the user wrote it; the
  sentence contains only times the user chose.

## Edge cases

| Case | Behaviour |
| --- | --- |
| No calendar connected | Screen works as a plain composer; no times section, no hold prompt beyond "Sent?" |
| Permission denied / Expo Go / web on phone preview | "Can't read your calendar here" with a reason; composer still works |
| Calendar read fails | Times section shows the error and "Try again"; composer still works |
| Overlapping and adjacent events | Merged; adjacent events with a buffer leave no gap |
| Event spanning midnight | Clipped per day correctly |
| Multi-day timed event | Blocks every window it covers |
| All-day event | Not busy, one-line note, times selectable |
| Tentative | Busy |
| Marked free | Not busy |
| DST change day | Windows computed in local wall time |
| Time zone change (travel) | Uses the device zone on phone, the account zone on web |
| Past times | Never offered; today's window starts at the next half hour |
| Held for someone else | Busy for others; listed as "offered to Sam" |
| Person has no phone | Find a time is hidden; existing actions unchanged |
| User says "No" to "Sent?" | Nothing created; draft kept |
| Offer expires (48h) | Card disappears, holds released, nothing else changes |
| Snooze | Card hidden for 1 day, hold window unchanged |
| Confirmed meetup | Busy from then on, even when its calendar is excluded |

## Offer / hold / confirm lifecycle

```
draft --Send--> Messages --return--> "Sent to Sam?"
   no  -> nothing
   yes -> reach-out logged + Offer(OPEN, expiresAt = now + holdHours) with 1-3 OfferSlots
Offer(OPEN):
   tap offered time  -> CONFIRMED, Meetup created (start,end), written to calendar on phone
   "Other time"      -> CONFIRMED with a Meetup at the chosen block or a typed time
   "Didn't work out" -> DECLINED, slots released
   snooze            -> snoozedUntil = now + 1 day (card hidden; hold unchanged)
   now >= expiresAt  -> treated as EXPIRED (lazily, on read), slots released
```

An offer's slots are busy for every other person while OPEN and not expired. The home screen shows
one card per person (the newest open offer; sending a new offer to the same person replaces the old
one).

## Sources

- **A. iPhone (EventKit)**, phase 2. Needs a development build; Expo Go and web show a plain
  explanation instead.
- **B. Calendar link (ICS)**, phase 4. Works on web and phone. Data can be a few minutes to hours old
  depending on the provider; the UI says so.
- **C. Google / Microsoft sign-in**, phase 5, behind `CALENDAR_OAUTH_ENABLED` (off).
