"use client";

import Link from "next/link";
import { AVAILABILITY_PRIVACY, AvailabilitySetup, useAvailability, useSaveAvailability } from "@/components/availability";
import { CalendarLinkSettings } from "@/components/calendar-link";
import { Button, Card, ErrorState, PageHeader, SectionTitle, Spinner } from "@/components/ui";

/** Settings > Calendar & availability: the one full page for "Possible times". */
export default function AvailabilityPage() {
  const { data, error, isPending, refetch } = useAvailability();
  const save = useSaveAvailability();
  return (
    <div className="space-y-6">
      <Link href="/settings" className="text-sm font-semibold text-primary">
        ← Settings
      </Link>
      <PageHeader title="Calendar & availability" subtitle="When you text someone, see times you're free and offer them in one tap." />
      {isPending ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          {!data.setupDone ? (
            <Card className="space-y-3 p-5">
              <p>Weekdays 5-9pm, weekends 10am-8pm, a 15-minute gap around events. You can change any of it below.</p>
              <Button loading={save.isPending} onClick={() => save.mutate({ setupDone: true })}>
                Show when I&rsquo;m free
              </Button>
            </Card>
          ) : null}
          <section>
            <SectionTitle>Your times</SectionTitle>
            <Card className="p-5">
              <AvailabilitySetup settings={data} />
            </Card>
          </section>
          <section>
            <SectionTitle>Calendar link</SectionTitle>
            <Card className="p-5">
              <CalendarLinkSettings />
            </Card>
          </section>
          <p className="text-sm text-muted">{AVAILABILITY_PRIVACY}</p>
          {data.setupDone ? (
            <Button variant="secondary" onClick={() => save.mutate({ setupDone: false })}>
              Turn off
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
