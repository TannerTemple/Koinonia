# Koinonia: instructions for every Claude session

Before doing anything else, read these files in this order:

1. `STATUS.md` (what works, what is stubbed, how to run it)
2. `docs/PLAN.md` (architecture and milestones)
3. `docs/DECISIONS.md` (every decision made so far, numbered)
4. `docs/AVAILABILITY_DECISIONS.md` (the product owner's decisions for the availability / "Possible times" feature; they win over PLAN.md for that feature)

Rules:

- Log every new decision, and every deviation from `docs/AVAILABILITY_DECISIONS.md`, as the next numbered entry in `docs/DECISIONS.md`, with the reason.
- Run `pnpm check` before each commit.
- Database changes go in new Prisma migrations only; never edit an existing migration.
- Never store, log or send to Sentry or analytics any calendar event titles, descriptions, attendees or locations.
