import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { VISIBLE_BLOCKS, dayOf, formatBlock, formatDayHeading, formatTimeRange, groupBlocksByDay, type FreeBlock } from "@koinonia/shared";
import { AVAILABILITY_PRIVACY, AvailabilitySetup, useAvailability, useSaveAvailability } from "@/components/availability-setup";
import { CalendarPermissionCard, PhoneCalendars } from "@/components/phone-calendars";
import { Body, Button, Card, ErrorState, IconButton, Loading, TextAction, Title, errorMessage } from "@/components/ui";
import { SUPPORT_MESSAGE } from "@/lib/phone-calendar";
import { checkedAgo, deviceTimeZone, type PossibleTimes } from "@/lib/possible-times";
import { radius, space, useTheme } from "@/lib/theme";

/** The same setup as Settings > Calendar & availability, as a sheet over the message screen. */
export function AvailabilitySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const settings = useAvailability();
  const save = useSaveAvailability();
  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxl }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Title style={{ fontSize: 22 }}>When you&rsquo;re free</Title>
          <TextAction label="Done" onPress={onClose} />
        </View>
        {settings.data ? (
          <>
            {!settings.data.setupDone ? (
              <Button icon="checkmark" label="Show when I'm free" loading={save.isPending} onPress={() => save.mutate({ setupDone: true })} />
            ) : null}
            <PhoneCalendars />
            <AvailabilitySetup settings={settings.data} />
            <Body muted style={{ fontSize: 13 }}>{AVAILABILITY_PRIVACY}</Body>
          </>
        ) : settings.error ? (
          <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
        ) : (
          <Loading />
        )}
      </ScrollView>
    </Modal>
  );
}

function TimeChip({ label, selected, disabled, onPress, note }: { label: string; selected: boolean; disabled: boolean; onPress: () => void; note?: string }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={note ? `${label}, ${note}` : label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 40,
        paddingHorizontal: 14,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: selected ? c.primary : c.border,
        backgroundColor: selected ? c.primary : c.surface,
        justifyContent: "center",
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ fontWeight: "700", fontSize: 14, color: selected ? c.onPrimary : c.text }}>{label}</Text>
      {note ? <Text style={{ fontSize: 11, color: selected ? c.onPrimary : c.textMuted }}>{note}</Text> : null}
    </Pressable>
  );
}

export type HeldElsewhere = { start: number; end: number; name: string };

/**
 * "Possible times": chips grouped by day, up to `max` picked. Shown only once set up; before
 * that, one dismissible card. With nothing connected the message screen is unchanged.
 */
export function PossibleTimesSection({
  times,
  selected,
  onToggle,
  max,
  heldElsewhere = [],
}: {
  times: PossibleTimes;
  selected: FreeBlock[];
  onToggle: (block: FreeBlock) => void;
  max: number;
  heldElsewhere?: HeldElsewhere[];
}) {
  const { c } = useTheme();
  const settings = useAvailability();
  const save = useSaveAvailability();
  const [sheet, setSheet] = useState(false);
  const [shown, setShown] = useState(VISIBLE_BLOCKS);
  const tz = deviceTimeZone();
  const now = Date.now();
  const today = dayOf(now, tz);

  if (times.state === "loading") return null;
  if (times.state === "not-set-up") {
    if (settings.data?.introDismissed) return null;
    return (
      <Card style={{ padding: space.lg, gap: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.sm }}>
          <Ionicons name="calendar-outline" size={22} color={c.primary} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontWeight: "700", fontSize: 16, color: c.text }}>Show when I&rsquo;m free</Text>
            <Body muted style={{ fontSize: 14 }}>See times from your calendar and offer them in one tap.</Body>
          </View>
          <IconButton icon="close" label="Not now" onPress={() => save.mutate({ introDismissed: true })} />
        </View>
        <Button small label="Set up" onPress={() => setSheet(true)} />
        <AvailabilitySheet open={sheet} onClose={() => setSheet(false)} />
      </Card>
    );
  }

  const header = (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <Text style={{ fontSize: 17, fontWeight: "800", color: c.text }}>Possible times</Text>
      <IconButton icon="settings-outline" label="Change when you're free" onPress={() => setSheet(true)} />
    </View>
  );

  let body: React.ReactNode;
  if (times.state === "unsupported") body = <Body muted style={{ fontSize: 14 }}>{SUPPORT_MESSAGE[times.support]}</Body>;
  else if (times.state === "needs-permission") body = <CalendarPermissionCard />;
  else if (times.state === "error")
    body = (
      <View style={{ gap: space.sm }}>
        <Body muted style={{ fontSize: 14 }}>Couldn&rsquo;t read your calendar: {errorMessage(times.error)}</Body>
        <Button small variant="secondary" label="Try again" onPress={times.refresh} />
      </View>
    );
  else {
    const { blocks, dayNotes } = times.result;
    const groups = groupBlocksByDay(blocks, shown);
    const noteDays = Object.keys(dayNotes).filter((d) => !groups.some((g) => g.day === d));
    const isSel = (b: FreeBlock) => selected.some((s) => s.start === b.start && s.end === b.end);
    body = (
      <View style={{ gap: space.md }}>
        {groups.length === 0 ? <Body muted style={{ fontSize: 14 }}>No free times in the next two weeks with your current settings.</Body> : null}
        {groups.map((g) => (
          <View key={g.day} style={{ gap: 6 }}>
            <Text style={{ fontWeight: "700", color: c.text }}>{formatDayHeading(g.day, today)}</Text>
            {dayNotes[g.day] ? <Text numberOfLines={1} style={{ fontSize: 13, color: c.textMuted }}>{dayNotes[g.day]}</Text> : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
              {g.blocks.map((b) => (
                <TimeChip
                  key={b.start}
                  label={formatTimeRange(b.start, b.end, tz)}
                  selected={isSel(b)}
                  disabled={!isSel(b) && selected.length >= max}
                  onPress={() => onToggle(b)}
                />
              ))}
            </View>
          </View>
        ))}
        {blocks.length > shown ? <TextAction label="Show more" onPress={() => setShown((s) => s + VISIBLE_BLOCKS)} /> : null}
        {noteDays.length ? <Text style={{ fontSize: 13, color: c.textMuted }}>{noteDays.map((d) => `${formatDayHeading(d, today)}: ${dayNotes[d]!.replace(/^All day: /, "all day ")}`).join(" · ")}</Text> : null}
        {heldElsewhere.length ? (
          <Text style={{ fontSize: 13, color: c.textMuted }}>
            {heldElsewhere.map((h) => `${formatBlock(h, tz, now)} offered to ${h.name}`).join(" · ")}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
          <Text style={{ fontSize: 13, color: c.textMuted, flexShrink: 1 }}>{checkedAgo(times.checkedAt, now)}, double-check your calendar.</Text>
          <TextAction label={times.refreshing ? "Checking…" : "Refresh"} onPress={times.refresh} disabled={times.refreshing} />
        </View>
        <Text style={{ fontSize: 13, color: c.textMuted }}>Pick up to {max}.</Text>
      </View>
    );
  }

  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      {header}
      {body}
      <AvailabilitySheet open={sheet} onClose={() => setSheet(false)} />
    </Card>
  );
}
