# Pilot Launch Plan: Newman Center, Spring 2027

> **For the coding agent:** This doc covers the product and growth plan for the first real pilot of this app (repo: `TannerTemple/Koinonia`). Read it together with `docs/AVAILABILITY_DECISIONS.md`. Before building anything below, check what already exists in the codebase. Extend existing models, screens and notification code instead of duplicating them. Where this doc and the code disagree, flag it to Tanner rather than guessing.

---

## 1. What the app is (and isn't)

- **Core job (about 80%):** help friends stay in touch. You reach out to people so nobody goes too long without contact.
- **Faith layer (about 20%):** praying for the friends you're keeping up with. This is what sets the app apart. It is **clearly faith-based** (Catholic roots, welcoming to Protestants). It is not a secular "personal CRM."
- **One friend reaching out to another**, not a tool for group leaders. Don't drift toward admin dashboards, announcements or church-management features. That's a different product (e.g., the "Called" app).
- **Not a Tend+ clone.** Tend+ is a secular, single-user reach-out app. Don't copy its screens, card art, text or "daily cards" wording. Our difference is that the app is two-sided and faith-based.

### Working public name: **Kept**
- "Keep in touch" (the 80%) and "I'll keep you in my prayers" (the 20%). Scripture tie: John 17:12 ("I kept them in your name").
- Planned subtitle: **"Kept: Steadfast Friendship"**. Icon direction: anchor (Hebrews 6:19, "a sure and steadfast anchor of the soul") or a votive candle.
- **The name isn't final.** Don't rename the repo, bundle IDs, packages or code identifiers. Only put user-facing strings (app display name, onboarding copy, notification text) behind a single config/constant so the name can change in one place.

---

## 2. Idea #1: Make both sides feel it (two-sided loop)

**Goal:** Every reach-out or prayer also reaches the *other* person. That message is the app's main way of spreading, because it makes the friend want the app too.

### Behavior
1. When a user logs a reach-out to a friend, or marks that they prayed for them, the friend gets a short, warm notification:
   - Prayer: **"Tanner kept you in prayer today 🙏"**
   - Reach-out: **"Tanner is thinking of you, so reply when you can."**
2. **If the friend is on the app:** send a push notification. Tapping it opens that friendship, with a one-tap way to return the favor.
3. **If the friend is NOT on the app:** the sender gets a share sheet with a pre-written text plus an invite link (deep link → App Store/TestFlight → opens straight into the connection with the sender). **Never send SMS or email automatically from the server.** The user sends it themselves from their phone.

### Rules
- **Privacy:** the notification says *that* someone prayed or reached out. It never includes private notes or prayer request details unless the sender explicitly chooses to share them.
- **Opt-in:** a user can turn off "let friends know when I pray for them" (default ON) and mute incoming "kept you" notifications (default ON).
- **Rate limit:** at most one "kept you" notification per sender → recipient per day, so it stays meaningful instead of spammy.
- **Copy lives in config** (see the name note above).

### Analytics events (needed for Idea #3)
`reach_out_logged`, `prayer_logged`, `kept_notification_sent`, `kept_notification_opened`, `invite_link_shared`, `invite_link_opened`, `invite_accepted` (new user signed up from an invite), `return_kept` (recipient kept the sender back).

---

## 3. Idea #2: Grow through campus ministries

**Goal:** Launch first with the Newman Center community after winter break, then use the same setup for other campus ministries (FOCUS campuses, other Newman Centers, Protestant campus groups).

### What the pilot needs in the product
- **Join code / invite link for a community** (e.g., "TCU Newman"). New users who join through it land in onboarding already connected to that community, so they can quickly find friends they already know.
- **The community is only for finding friends.** After someone joins, everything stays one-to-one between friends. No feed, no group chat, no leader admin tools for the pilot.
- **Fast onboarding:** sign up → join community → pick 3–5 friends to keep up with → set how often to reach out to each → done. Aim for under 2 minutes.
- **Attribution:** record which community/invite each user came from (`community_id`, `invited_by`), so later we can see which ministry brought in which users.

### Launch logistics (Tanner's side, listed for context)
- Announce in the first weeks of the spring semester at the Newman Center (Mass announcements, small groups, student leaders).
- Recruit **20–30 pilot users**. Ideally they're friends with each other, since the app works better the more of your friends are on it.
- Distribution: TestFlight first, or the App Store if it's approved in time. Keep the web app as a fallback for Android users.

---

## 4. Idea #3: Test before building more (4-week pilot)

**Goal:** Find out whether people actually keep using the app *before* adding more features.

### Success bar
- **Primary metric: week-4 weekly retention.** Of the users who signed up in the pilot's first week, what % are still active (opened the app AND logged at least one reach-out or prayer) during week 4?
  - **≥ about 33%** → the idea works. Keep building.
  - **< about 33%** → change the core experience (prompts, notifications, onboarding) before adding features.
- **Secondary metrics:**
  - Reach-outs + prayers logged per active user per week
  - % of "kept you" notifications that get opened
  - **Viral loop:** invites shared per user, invite → signup conversion, and % of recipients who `return_kept`
  - Average number of friends set up per user

### What to build for this
- The analytics events from Idea #1, plus `app_opened` and `onboarding_completed`, stored in our own database (no heavy third-party analytics needed for 30 users).
- A **simple admin-only metrics page or script** that outputs the numbers above by week for the pilot group. Behind auth, not visible to normal users.
- A short **in-app feedback prompt** at the end of week 2 and week 4 ("What would make you use this more?").

### What NOT to build during the pilot
- No new big features (groups/feeds, AI suggestions, payments/subscriptions, Android-native app). Bug fixes and changes that improve retention only, until the week-4 numbers are in.

---

## 5. Suggested build order before the pilot

1. Put user-facing name and copy in config (so "Kept" or another name can be swapped in).
2. Analytics events + the metrics script/page (so the pilot is measured from day 1).
3. Two-sided "kept you" notifications + rate limit + opt-outs.
4. Invite links with deep linking (existing user → push; new user → share sheet).
5. Community join code + quick onboarding + attribution.
6. Feedback prompts at weeks 2 and 4.
7. Make sure the calendar-availability work from `docs/AVAILABILITY_DECISIONS.md` doesn't block any of the above. If it's not ready, ship the pilot without it.

## 6. Open questions for Tanner
- Final public name: **Kept**, or another one?
- Pilot on TestFlight only, or try for App Store approval before the semester starts?
- Should prayer requests be shareable with friends in the pilot, or stay private notes only?
- Who at the Newman Center (chaplain, student leaders) should approve the announcement?
