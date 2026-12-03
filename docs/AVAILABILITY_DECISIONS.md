# Availability Feature: Product Decisions

**Status:** Decided by Tanner (product owner), Dec 3, 2026. These are product decisions, not suggestions.
Read this before building or changing anything related to availability, "Possible times", holds, or meetups.
If a decision here conflicts with something in `PLAN.md`, this file wins for this feature. Log any
deviation in `docs/DECISIONS.md` with the reason.

## Why this feature exists

Koinonia already reminds users to reach out and opens Messages to the right person. The next step is
removing the friction of "when am I free?". When reaching out, the app shows the user's free times
from their calendar so they can offer them in the message without opening their calendar app.

The user must stay in control the whole way. Anything shown is a suggestion. The user double-checks
and edits before sending.

## Core principles

1. **Optional and quiet.** If no calendar is connected, the reach-out screen works exactly as it did
   before. Never block or nag.
2. **Simple.** The app's users drop apps that feel complex. Setup is one tap with sensible defaults.
3. **Private.** The app only needs busy/free times. See "Privacy" below.
4. **The user decides.** Suggestions can be edited, ignored or overridden at every step.

## Defaults and settings (all user-adjustable)

| Setting | Default | Options |
|---|---|---|
| Weekday window | 5-9 pm | Any range, 30-min steps |
| Weekend window | 10 am - 8 pm | Any range, 30-min steps |
| Look-ahead | 14 days | Fixed at 14 for now |
| Minimum block | 30 min, measured AFTER buffers | 30 / 60 / 90 min |
| Buffer around events | 15 min before and 15 min after | 0 / 15 / 30 min |
| Times per message | up to 3 (user can pick 1, 2 or 3) | 1-3 |
| Hold duration | 48 hours | Configurable |

Rationale for the 30-min minimum: with 15-min buffers a 30-min gap is still enough for a quick coffee
before class or work. Rank longest blocks first and cap the visible list, with "show more", so small
gaps don't become noise.

## Settings UX

- **One full settings page:** Settings > "Calendar & availability". This is the single home for all
  controls.
- **Same setup as a bottom sheet** from the reach-out screen (not a separate page). First time, a
  one-time dismissible card "Show when I'm free" opens it. After setup, a small gear on the "Possible
  times" section reopens it.
- **Home screen:** one dismissible nudge ("Show when you're free to meet") until set up or dismissed.
  Never repeat it after dismissal. No permanent "set up calendar" link on every person.
- **Sliders:** two compact dual-handle range sliders, **Weekdays** and **Weekends**, snapping to
  30 min, with the chosen times shown. Side by side on web, stacked tightly on phone. Provide
  tap-to-type as an accessible fallback. A collapsed "Customize by day" is for power users.
- **Calendars that count as busy:** chosen once in setup. Default is all calendars EXCEPT holidays,
  birthdays and the app's own Koinonia reminder calendar.

## What counts as busy

- **Timed events:** busy. **Tentative events:** busy.
- **All-day events do NOT block the user** (birthdays, holidays, "Exam day"...). The user may still
  have free time those days.
- **But show them.** The day shows a small one-line note, e.g. "All day: Exam", and the times stay
  selectable. The user decides whether the time still works. Keep this to one line per day.
- **The app's own reminder calendar** (the Koinonia feed) never blocks the user.
- **Confirmed meetups DO block time** (see lifecycle). They are stored in the app and also written to
  the user's chosen calendar, NOT the Koinonia reminder calendar. Do not let excluding the reminder
  calendar cause a confirmed meetup to stop blocking.

## Reach-out screen: "Possible times"

- Chips grouped by day (e.g. "Thu 6-8pm"). Tap to select up to 3.
- Show "checked 5 min ago, double-check your calendar" and a refresh control. Data can be slightly
  stale, especially from a calendar link, and the app must say so plainly.
- Selected times drop into the draft as a natural editable sentence, e.g.
  "I'm free Thu 6-8pm or Sat 2-5pm, want to grab coffee?"
- **Plug-and-play message builder:** (1) time chips, (2) activity chips: coffee, a meal, hang out,
  quick catch-up before class, (3) the person's name inserted automatically.
- **Notes:** show the person's latest note above the draft as a reminder only. No auto-generated text
  from notes in this version. AI suggestions are a possible later version.
- **Send** opens Messages to that person's number with the body prefilled, as the app already does
  (handle iOS and Android `sms:` formats; on web, a copy button plus an `sms:` link).

## Offer / hold / confirm lifecycle

Opening Messages does not prove a message was sent. So:

1. **Sent?** When the user returns to the app after opening Messages, ask a light "Sent to Sam?"
   (yes / no).
   - **Yes:** mark the person as reached out and create holds on the offered times.
   - **No:** create nothing.
2. **Hold:** offered times are held for 48 hours. A held time is not offered to other people and shows
   as "offered to Sam".
3. **Follow-up on the home screen:** one card per person with an open offer: "Did Sam reply?" showing
   the offered times plus **"Other time"** and **"Didn't work out"**. Allow snooze. The card and hold
   expire after the hold window. An optional opt-in reminder notification may be added, with generic
   wording and no names or times.
4. **Confirm:** tapping one of the offered times confirms the meetup. "Other time" lets the user pick
   from free blocks or enter one manually.
   - Store the meetup in the app, and write it to the user's chosen calendar (default: main calendar).
   - It always counts as busy from then on and appears in the person's history.
5. **Release:** declined or expired holds are released and the times become offerable again.

## Where the calendar data comes from

| Source | Covers | Notes |
|---|---|---|
| **A. iPhone calendar (EventKit)** | Google, Outlook, iCloud if added to the phone | Build first. One permission, computed on device. Needs a development build, not Expo Go. Degrade gracefully in Expo Go and on web |
| **B. Private calendar link (ICS URL)** | Any calendar, and the web | The user pastes a Google "secret address", an Outlook published calendar or an iCloud public link. Must be SSRF-safe. Data can be slightly stale |
| **C. Google / Microsoft login** | Google and Microsoft | Build last, behind `CALENDAR_OAUTH_ENABLED`, OFF by default. Research scopes and whether Google verification is required. Mocks only until Tanner sets up cloud projects |

## Privacy rules (non-negotiable)

- Only busy/free intervals are needed. **Never store, log or send to Sentry/analytics event titles,
  descriptions, attendees or locations.**
- **One exception, on screen only:** all-day event titles may be shown to their owner in the UI (the
  "All day: Exam" note). On iPhone they are read locally. For the calendar-link source they may be
  returned in a response and held in memory only. They are never persisted or logged.
- For the calendar-link source, store the URL encrypted and cache only busy intervals with a short
  TTL. No titles in the database.
- On iPhone, free times are computed on the device. No calendar content is uploaded.
- "Disconnect" and account deletion remove cached intervals, stored URLs, holds and meetups. Data
  export includes settings and meetups.
- Update the privacy policy and in-app data text when this ships.

## Out of scope for this version

- AI-written messages or note-based suggestions
- Per-person or per-relationship-type availability
- Time ranges beyond 14 days
- Group scheduling or inviting multiple people to one slot
- Reading calendars through a Google / Microsoft login without the off-by-default flag

## Testing expectations

Unit tests for the slot algorithm (overlaps, adjacent events, midnight crossing, DST, time zones,
buffers, minimum block, merging, ranking), ICS parsing with recurring events and time zones, the SSRF
blocklist, no title leakage into the database or logs, hold and confirmation logic, meetups blocking
time, and the Messages link format. Add a section to `docs/TEST_ON_PHONE.md` for testing the iPhone
calendar read on a real device.
