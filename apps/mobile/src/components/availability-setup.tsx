import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Platform, Switch, Text, useWindowDimensions, View } from "react-native";
import { BUFFER_OPTIONS, MIN_BLOCK_OPTIONS, type AvailabilityPrefs, type AvailabilitySettings, type AvailabilitySettingsUpdate, type TimeWindow } from "@koinonia/shared";
import { Body, Chip, ChipRow, Disclosure, FormError, Label } from "@/components/ui";
import { TimeRangeSlider } from "@/components/range-slider";
import { api } from "@/lib/api";
import { replyRemindersOn, setReplyReminders } from "@/lib/notifications";
import { space, useTheme } from "@/lib/theme";

export const useAvailability = () => useQuery({ queryKey: ["availability"], queryFn: api.availability.get });

/** Saves and puts the answer straight into the cache, so every screen agrees at once. */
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

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
type DayKey = "0" | "1" | "2" | "3" | "4" | "5" | "6";

/**
 * The whole setup: the same component on the full settings page and in the bottom sheet
 * on the message screen. Every change saves at once.
 */
export function AvailabilitySetup({ settings, calendars }: { settings: AvailabilitySettings; calendars?: React.ReactNode }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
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
    <View style={{ gap: space.lg }}>
      <View style={{ gap: space.sm }}>
        <Label>When could you usually meet?</Label>
        <View style={{ flexDirection: width >= 640 ? "row" : "column", gap: width >= 640 ? space.xl : space.md }}>
          <TimeRangeSlider label="Weekdays" value={prefs.weekday} onChange={(weekday) => set({ weekday })} />
          <TimeRangeSlider label="Weekends" value={prefs.weekend} onChange={(weekend) => set({ weekend })} />
        </View>
      </View>

      <Disclosure label="Customize by day" open={byDay} onToggle={() => setByDay((o) => !o)}>
        <View style={{ gap: space.md }}>
          {DAY_NAMES.map((name, i) => {
            const key = String(i) as DayKey;
            const override = prefs.days?.[key];
            const fallback = i === 0 || i === 6 ? prefs.weekend : prefs.weekday;
            return (
              <View key={name} style={{ gap: space.xs }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
                  <Text style={{ width: 96, fontWeight: "700", color: c.text }}>{name}</Text>
                  <Chip label="Usual" selected={override === undefined} onPress={() => setDay(key, undefined)} />
                  <Chip label="Not this day" selected={override === null} onPress={() => setDay(key, null)} />
                  <Chip label="Other times" selected={!!override} onPress={() => setDay(key, override ?? fallback)} />
                </View>
                {override ? <TimeRangeSlider label={name} value={override} onChange={(w) => setDay(key, w)} /> : null}
              </View>
            );
          })}
        </View>
      </Disclosure>

      <View>
        <Label>Leave a gap around events</Label>
        <ChipRow>
          {BUFFER_OPTIONS.map((m) => (
            <Chip key={m} label={m ? `${m} min` : "None"} selected={prefs.bufferMin === m} onPress={() => set({ bufferMin: m })} />
          ))}
        </ChipRow>
      </View>
      <View>
        <Label>Shortest time worth offering</Label>
        <ChipRow>
          {MIN_BLOCK_OPTIONS.map((m) => (
            <Chip key={m} label={m === 90 ? "1.5 hours" : m === 60 ? "1 hour" : "30 min"} selected={prefs.minBlockMin === m} onPress={() => set({ minBlockMin: m })} />
          ))}
        </ChipRow>
      </View>
      <View>
        <Label>Times per message, at most</Label>
        <ChipRow>
          {[1, 2, 3].map((n) => (
            <Chip key={n} label={String(n)} selected={prefs.maxPerMessage === n} onPress={() => set({ maxPerMessage: n })} />
          ))}
        </ChipRow>
      </View>
      <View>
        <Label>Hold offered times for</Label>
        <ChipRow>
          {[24, 48, 72].map((h) => (
            <Chip key={h} label={`${h / 24 === 1 ? "1 day" : `${h / 24} days`}`} selected={prefs.holdHours === h} onPress={() => set({ holdHours: h })} />
          ))}
        </ChipRow>
        <Body muted style={{ fontSize: 13, marginTop: space.xs }}>Times you offer someone aren&rsquo;t offered to anyone else until they answer or this runs out.</Body>
      </View>
      <ReplyReminderToggle />
      {calendars}
      <FormError error={save.error} />
    </View>
  );
}

/** Opt-in, kept on this phone: one generic "Any replies?" a day after an offer. */
function ReplyReminderToggle() {
  const { c } = useTheme();
  const qc = useQueryClient();
  const on = useQuery({ queryKey: ["replyReminder"], queryFn: replyRemindersOn, enabled: Platform.OS !== "web" });
  if (Platform.OS === "web" || on.data === undefined) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontWeight: "700", color: c.text }}>Remind me to check for replies</Text>
        <Body muted style={{ fontSize: 13 }}>A day after you offer times. It never names anyone or shows times.</Body>
      </View>
      <Switch
        accessibilityLabel="Remind me to check for replies"
        value={on.data}
        onValueChange={async (v) => {
          await setReplyReminders(v);
          qc.setQueryData(["replyReminder"], v);
        }}
      />
    </View>
  );
}

/** Plain words for the settings page and the privacy section. */
export const AVAILABILITY_PRIVACY =
  "Only busy and free times are used. On iPhone your calendar is read on the phone and nothing from it is uploaded. Event names are never saved or sent anywhere.";
