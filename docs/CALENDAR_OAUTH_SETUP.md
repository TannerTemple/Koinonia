# Reading Google and Microsoft calendars through sign-in (off by default)

Status: **adapters only, tested against fakes.** `CALENDAR_OAUTH_ENABLED` is `false` unless you set it,
and nothing in the apps offers it yet. The iPhone calendar and the calendar link cover most people
without any of this. Build the rest only if testers ask for it.

Research checked on 3 Dec 2026 against Google's and Microsoft's documentation. Consent screens and
labels change; check them again when you start.

## Google

| Question | Answer |
| --- | --- |
| Narrowest scope | `https://www.googleapis.com/auth/calendar.freebusy` ("View your availability in your calendars"). The `freeBusy` endpoint returns busy ranges only, never titles. `calendar.events.freebusy` is the alternative for calendars shared with the user. |
| Verification | Calendar scopes are listed on the consent screen as sensitive or restricted; Google requires app verification for sensitive scopes (typically 3-5 business days, a justification per scope, a privacy policy on your domain, and a demo video). Check how `calendar.freebusy` is classified on your own project's consent screen. Until verified, only test users you add (up to 100) can connect, and they see an "unverified app" warning. |
| What the code does | `googleBusy()` in `apps/api/src/lib/calendar-oauth.ts`: `POST /calendar/v3/freeBusy` for `primary` over the next 14 days. Busy ranges only (no all-day notes: free/busy does not say which events are all-day). |

Steps when you build it:

1. Google Cloud console, the same project as Google sign-in ([SIGNIN_SETUP.md](SIGNIN_SETUP.md)). Enable the **Google Calendar API**.
2. OAuth consent screen: add the `calendar.freebusy` scope, keep the app in **Testing**, add yourself as a test user.
3. Use a separate OAuth client (or the same web client) with redirect `https://<api>/v1/calendar-oauth/google/callback`.
4. Set `CALENDAR_OAUTH_ENABLED=true`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
5. Submit for verification before inviting more than a few testers.

## Microsoft

| Question | Answer |
| --- | --- |
| Narrowest permission | Delegated `Calendars.ReadBasic` (events without body, attachments or extensions; no admin consent needed), plus `offline_access` for a refresh token. |
| Why not getSchedule | `getSchedule` is the free/busy API, but it does not support personal Microsoft accounts (outlook.com, hotmail). `calendarView` works for both. |
| What the code does | `microsoftBusy()`: `GET /me/calendarView` with `$select=start,end,showAs,isAllDay,isCancelled` only, so titles, locations and attendees are never requested. Follows `@odata.nextLink` up to 10 pages. |
| Known risk | Some people report personal accounts failing with `Calendars.ReadBasic` and working with `Calendars.Read`. Try ReadBasic first; widen only if a personal-account test fails. |
| Verification | No Google-style review. Publisher verification (a Microsoft Partner Network ID) removes the "unverified" label on the consent screen and is needed for some work and school tenants to allow user consent. |

Steps when you build it:

1. Entra admin center, the app registration from sign-in. Add the redirect `https://<api>/v1/calendar-oauth/microsoft/callback`.
2. API permissions: Microsoft Graph, Delegated, `Calendars.ReadBasic` and `offline_access`.
3. Set `CALENDAR_OAUTH_ENABLED=true`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`.

## Still to build (in this order)

1. Connect flow: reuse the PKCE and state handling from sign-in (`apps/api/src/signin`), asking only for the scopes above.
2. Store the refresh token sealed with `CALENDAR_LINK_KEY` (`lib/seal.ts`), in a new table with a new migration; delete it on disconnect and with the account.
3. A busy endpoint shaped like `/me/calendar-link/busy` (same 15-minute cache, no titles), so the apps need no new screen logic.
4. A "Connect Google / Microsoft" button in Calendar & availability, shown only when `GET /v1/calendar-oauth` says `enabled`.
5. Privacy policy: name the scope and say tokens are stored encrypted and deleted on disconnect.
