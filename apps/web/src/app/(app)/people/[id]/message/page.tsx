"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ACTIVITIES, buildAvailabilityMessage, formatBlock, smsLink, type ActivityKey, type FreeBlock } from "@koinonia/shared";
import { useAvailability } from "@/components/availability";
import { useLinkTimes } from "@/components/calendar-link";
import { PossibleTimesSection } from "@/components/possible-times";
import { Button, Card, ErrorState, FormError, PageHeader, Spinner, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth";
import { useContact } from "@/lib/hooks";
import { cn } from "@/lib/cn";

/** "Text Sam" on the web: build the message, copy it, and open Messages where the device can. */
export default function MessagePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const user = useUser();
  const { data: contact, error, isPending, refetch } = useContact(id);
  const settings = useAvailability();
  const times = useLinkTimes(id);
  const [selected, setSelected] = useState<FreeBlock[]>([]);
  const [activity, setActivity] = useState<ActivityKey | null>(null);
  const [withName, setWithName] = useState(true);
  const [text, setText] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  if (isPending) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const first = contact.name.split(" ")[0] ?? contact.name;
  const max = settings.data?.prefs.maxPerMessage ?? 3;
  const sorted = [...selected].sort((a, b) => a.start - b.start);
  const generated = buildAvailabilityMessage({ times: sorted.map((b) => formatBlock(b, user.timezone, Date.now())), activity, name: withName ? first : null });
  const body = text ?? generated;
  const latestNote = [...contact.notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const toggle = (b: FreeBlock) => setSelected((cur) => (cur.some((s) => s.start === b.start) ? cur.filter((s) => s.start !== b.start) : cur.length >= max ? cur : [...cur, b]));
  const pill = (on: boolean) => cn("min-h-10 rounded-full border px-4 text-sm font-semibold", on ? "border-primary bg-primary text-on-primary" : "border-border bg-surface hover:bg-primary-soft");

  const markSent = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await api.contacts.reachOut(contact.id, { channel: "TEXT" });
      if (sorted.length) await api.offers.create(contact.id, { slots: sorted.map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() })), activity });
      await qc.invalidateQueries();
      router.push(`/people/${contact.id}`);
    } catch (e) {
      setSaveError(e);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Link href={`/people/${contact.id}`} className="text-sm font-semibold text-primary">
        ← {contact.name}
      </Link>
      <PageHeader title={`Text ${first}`} subtitle="Offer a few times you're free. You can change every word before it's sent." />
      <PossibleTimesSection times={times} selected={selected} onToggle={toggle} max={max} />
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">What would you like to do?</legend>
        <div className="flex flex-wrap gap-2">
          {ACTIVITIES.map((a) => (
            <button key={a.key} type="button" aria-pressed={activity === a.key} className={pill(activity === a.key)} onClick={() => setActivity((cur) => (cur === a.key ? null : a.key))}>
              {a.label}
            </button>
          ))}
          <button type="button" aria-pressed={withName} className={pill(withName)} onClick={() => setWithName((v) => !v)}>
            Say &ldquo;Hi {first}&rdquo;
          </button>
        </div>
      </fieldset>
      {latestNote ? (
        <Card className="p-4">
          <p className="text-sm font-semibold text-muted">Your latest note about {first}</p>
          <p className="line-clamp-3">{latestNote.body}</p>
        </Card>
      ) : null}
      <div className="space-y-2">
        <label htmlFor="message" className="block text-sm font-semibold">
          Message
        </label>
        <Textarea id="message" rows={4} maxLength={1000} value={body} onChange={(e) => setText(e.target.value)} />
        {text !== null && text !== generated ? (
          <button type="button" className="text-sm font-semibold text-primary" onClick={() => setText(null)}>
            Rewrite with my picks
          </button>
        ) : null}
      </div>
      {contact.phone ? (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!body.trim()}
            onClick={async () => {
              await navigator.clipboard?.writeText(body).catch(() => undefined);
              setCopied(true);
              setAsking(true);
            }}
          >
            {copied ? "Copied" : "Copy message"}
          </Button>
          <a
            href={smsLink(contact.phone, body, /iPhone|iPad|Macintosh/.test(typeof navigator === "undefined" ? "" : navigator.userAgent) ? "ios" : "android")}
            onClick={() => setAsking(true)}
            className="inline-flex min-h-11 items-center rounded-xl border border-border bg-surface px-4 font-semibold text-primary hover:bg-surface-alt"
          >
            Open in Messages
          </a>
        </div>
      ) : (
        <p className="text-muted">Add {first}&rsquo;s phone number to text them from here.</p>
      )}
      {asking ? (
        <Card className="space-y-3 p-5" role="dialog" aria-label={`Sent to ${first}?`}>
          <p className="font-semibold">Sent to {first}?</p>
          {sorted.length ? <p className="text-sm text-muted">If yes, the times you offered are held for {first} for a while.</p> : null}
          <div className="flex gap-2">
            <Button loading={saving} onClick={() => void markSent()}>Yes</Button>
            <Button variant="secondary" onClick={() => setAsking(false)}>No</Button>
          </div>
          <FormError error={saveError} />
        </Card>
      ) : null}
    </div>
  );
}
