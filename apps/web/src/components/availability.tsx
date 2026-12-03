"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BUFFER_OPTIONS, MIN_BLOCK_OPTIONS, formatMinutes, parseTimeOfDay, type AvailabilityPrefs, type AvailabilitySettings, type AvailabilitySettingsUpdate, type TimeWindow } from "@koinonia/shared";
import { Disclosure, FormError } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

export const useAvailability = () => useQuery({ queryKey: ["availability"], queryFn: api.availability.get });

export function useSaveAvailability() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AvailabilitySettingsUpdate) => api.availability.update(input),
    onMutate: (input) => {
      const prev = qc.getQueryData<AvailabilitySettings>(["availability"]);
      if (prev) qc.setQueryData<AvailabilitySettings>(["availability"], { ...prev, ...input, prefs: input.prefs ?? prev.prefs });
      return { prev };
    },
    onError: (_e, _i, context) => context?.prev && qc.setQueryData(["availability"], context.prev),
    onSuccess: (data) => qc.setQueryData(["availability"], data),
  });
}

export const AVAILABILITY_PRIVACY =
  "Only busy and free times are used. Event names are never saved or sent anywhere. On iPhone your calendar is read on the phone and nothing from it is uploaded.";

function PillChoice<T extends string | number>({ label, options, value, onChange, format }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; format: (v: T) => string }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={String(o)}
            type="button"
            aria-pressed={value === o}
            onClick={() => onChange(o)}
            className={cn("min-h-10 rounded-full border px-4 text-sm font-semibold", value === o ? "border-primary bg-primary text-on-primary" : "border-border bg-surface")}
          >
            {format(o)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Two native range inputs laid over one track: keyboard and screen readers get real sliders
 * (arrow keys move 30 minutes). Clicking the times opens boxes to type them instead.
 */
export function TimeRangeSlider({ label, value, onChange }: { label: string; value: TimeWindow; onChange: (w: TimeWindow) => void }) {
  const [live, setLive] = useState<TimeWindow | null>(null);
  const [typing, setTyping] = useState(false);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const shown = live ?? value;
  const crosses = shown.end < shown.start;
  const text = `${formatMinutes(shown.start)} - ${formatMinutes(shown.end)}${crosses ? " (next day)" : ""}`;
  const commit = () => {
    if (live) onChange(live);
    setLive(null);
  };
  const thumb =
    "pointer-events-none absolute inset-x-0 top-0 h-7 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-primary [&::-webkit-slider-thumb]:bg-surface [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:size-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-primary [&::-moz-range-thumb]:bg-surface focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-primary";
  const pct = (m: number) => `${(m / 1440) * 100}%`;
  const s = parseTimeOfDay(from);
  const e = parseTimeOfDay(until);
  const valid = s !== null && e !== null && s !== e;
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <button
          type="button"
          className="text-sm font-semibold text-primary underline-offset-2 hover:underline"
          aria-label={`${label}: ${text}. Type the times instead.`}
          onClick={() => {
            setFrom(formatMinutes(value.start));
            setUntil(formatMinutes(value.end));
            setTyping((t) => !t);
          }}
        >
          {text}
        </button>
      </div>
      <div className="relative h-7">
        <div className="absolute inset-x-3 top-3 h-1 rounded bg-border" />
        {crosses ? (
          <>
            <div className="absolute top-3 h-1 bg-primary" style={{ left: pct(shown.start), right: "0.75rem" }} />
            <div className="absolute top-3 h-1 bg-primary" style={{ left: "0.75rem", width: pct(shown.end) }} />
          </>
        ) : (
          <div className="absolute top-3 h-1 bg-primary" style={{ left: pct(shown.start), width: `calc(${pct(shown.end)} - ${pct(shown.start)})` }} />
        )}
        <input
          type="range"
          min={0}
          max={1410}
          step={30}
          value={shown.start}
          aria-label={`${label} from`}
          aria-valuetext={formatMinutes(shown.start)}
          className={thumb}
          onChange={(ev) => {
            const v = Number(ev.target.value);
            setLive({ start: v, end: crosses ? shown.end : Math.max(shown.end, v + 30) });
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
        <input
          type="range"
          min={30}
          max={1440}
          step={30}
          value={shown.end}
          aria-label={`${label} until`}
          aria-valuetext={formatMinutes(shown.end)}
          className={thumb}
          onChange={(ev) => {
            const v = Number(ev.target.value);
            setLive({ start: crosses ? shown.start : Math.min(shown.start, v - 30), end: v });
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
      </div>
      {typing ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!valid) return;
            onChange({ start: s % 1440, end: e === 0 ? 1440 : e });
            setTyping(false);
          }}
        >
          <input aria-label={`${label} from`} value={from} onChange={(ev) => setFrom(ev.target.value)} className="min-h-10 w-24 rounded-lg border border-border bg-surface px-2" />
          <span className="text-muted">to</span>
          <input aria-label={`${label} until`} value={until} onChange={(ev) => setUntil(ev.target.value)} className="min-h-10 w-24 rounded-lg border border-border bg-surface px-2" />
          <button type="submit" disabled={!valid} className="font-semibold text-primary disabled:text-muted">
            Set
          </button>
        </form>
      ) : null}
    </div>
  );
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
type DayKey = "0" | "1" | "2" | "3" | "4" | "5" | "6";

export function AvailabilitySetup({ settings }: { settings: AvailabilitySettings }) {
  const save = useSaveAvailability();
  const [byDay, setByDay] = useState(Object.keys(settings.prefs.days ?? {}).length > 0);
  const prefs = settings.prefs;
  const set = (patch: Partial<AvailabilityPrefs>) => save.mutate({ prefs: { ...prefs, ...patch } });
  const setDay = (day: DayKey, w: TimeWindow | null | undefined) => {
    const days = { ...prefs.days };
    if (w === undefined) delete days[day];
    else days[day] = w;
    set({ days });
  };
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <p className="text-sm font-semibold">When could you usually meet?</p>
        <div className="flex flex-col gap-4 sm:flex-row sm:gap-8">
          <TimeRangeSlider label="Weekdays" value={prefs.weekday} onChange={(weekday) => set({ weekday })} />
          <TimeRangeSlider label="Weekends" value={prefs.weekend} onChange={(weekend) => set({ weekend })} />
        </div>
      </div>
      <Disclosure label="Customize by day" open={byDay} onToggle={() => setByDay((o) => !o)}>
        <div className="space-y-4">
          {DAY_NAMES.map((name, i) => {
            const key = String(i) as DayKey;
            const override = prefs.days?.[key];
            const fallback = i === 0 || i === 6 ? prefs.weekend : prefs.weekday;
            const mode = override === undefined ? "usual" : override === null ? "off" : "custom";
            return (
              <div key={name} className="space-y-2">
                <PillChoice
                  label={name}
                  options={["usual", "off", "custom"] as const}
                  value={mode}
                  format={(m) => (m === "usual" ? "Usual" : m === "off" ? "Not this day" : "Other times")}
                  onChange={(m) => setDay(key, m === "usual" ? undefined : m === "off" ? null : (override ?? fallback))}
                />
                {override ? <TimeRangeSlider label={name} value={override} onChange={(w) => setDay(key, w)} /> : null}
              </div>
            );
          })}
        </div>
      </Disclosure>
      <PillChoice label="Leave a gap around events" options={BUFFER_OPTIONS} value={prefs.bufferMin} onChange={(bufferMin) => set({ bufferMin })} format={(m) => (m ? `${m} min` : "None")} />
      <PillChoice
        label="Shortest time worth offering"
        options={MIN_BLOCK_OPTIONS}
        value={prefs.minBlockMin}
        onChange={(minBlockMin) => set({ minBlockMin })}
        format={(m) => (m === 90 ? "1.5 hours" : m === 60 ? "1 hour" : "30 min")}
      />
      <PillChoice label="Times per message, at most" options={[1, 2, 3] as const} value={prefs.maxPerMessage as 1 | 2 | 3} onChange={(maxPerMessage) => set({ maxPerMessage })} format={String} />
      <div>
        <PillChoice label="Hold offered times for" options={[24, 48, 72] as const} value={prefs.holdHours as 24 | 48 | 72} onChange={(holdHours) => set({ holdHours })} format={(h) => (h === 24 ? "1 day" : `${h / 24} days`)} />
        <p className="mt-1 text-sm text-muted">Times you offer someone aren&rsquo;t offered to anyone else until they answer or this runs out.</p>
      </div>
      <FormError error={save.error} />
    </div>
  );
}
