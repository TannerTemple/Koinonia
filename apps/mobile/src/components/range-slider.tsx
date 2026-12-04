import { useRef, useState } from "react";
import { type LayoutChangeEvent, PanResponder, Pressable, Text, TextInput, View } from "react-native";
import { formatMinutes, parseTimeOfDay, type TimeWindow } from "@koinonia/shared";
import { radius, space, useTheme } from "@/lib/theme";

const STEP = 30;
const DAY = 1440;
const THUMB = 28;
const snap = (m: number) => Math.max(0, Math.min(DAY, Math.round(m / STEP) * STEP));

/**
 * A compact two-handle time range, snapping to 30 minutes. Each handle is an "adjustable"
 * control for VoiceOver (swipe up / down moves it 30 minutes), and tapping the times opens
 * two boxes to type them instead.
 */
export function TimeRangeSlider({ label, value, onChange }: { label: string; value: TimeWindow; onChange: (next: TimeWindow) => void }) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const [live, setLive] = useState<TimeWindow | null>(null);
  const [typing, setTyping] = useState(false);
  const shown = live ?? value;
  const crosses = shown.end < shown.start;

  // PanResponders are made once; refs carry the current values into them.
  const ref = useRef({ value, width, onChange });
  ref.current = { value, width, onChange };
  const make = (which: "start" | "end") => {
    let origin = 0;
    let latest: TimeWindow = value;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        origin = ref.current.value[which];
        latest = ref.current.value;
      },
      onPanResponderMove: (_e, g) => {
        const w = ref.current.width || 1;
        const m = snap(origin + (g.dx / w) * DAY);
        const cur = ref.current.value;
        latest = which === "start" ? { start: Math.min(m, DAY - STEP), end: Math.max(cur.end, Math.min(m, DAY - STEP) + STEP) } : { start: Math.min(cur.start, Math.max(m, STEP) - STEP), end: Math.max(m, STEP) };
        setLive(latest);
      },
      onPanResponderRelease: () => {
        setLive(null);
        ref.current.onChange(latest);
      },
      onPanResponderTerminate: () => setLive(null),
    });
  };
  const startPan = useRef(make("start")).current;
  const endPan = useRef(make("end")).current;

  const nudge = (which: "start" | "end", by: number) => {
    const next = { ...value, [which]: snap(value[which] + by) };
    if (next.start === next.end) return;
    onChange(next);
  };
  const x = (m: number) => (m / DAY) * Math.max(0, width - THUMB);
  const rangeText = `${formatMinutes(shown.start)} - ${formatMinutes(shown.end)}${crosses ? " (next day)" : ""}`;

  return (
    <View style={{ gap: space.xs, flex: 1, minWidth: 220 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ fontSize: 14, fontWeight: "700", color: c.text }}>{label}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${rangeText}. Tap to type the times.`} onPress={() => setTyping((t) => !t)} hitSlop={8}>
          <Text style={{ fontSize: 14, fontWeight: "700", color: c.primary }}>{rangeText}</Text>
        </Pressable>
      </View>
      <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={{ height: THUMB + 4, justifyContent: "center" }}>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: c.border, marginHorizontal: THUMB / 2 }} />
        {width ? (
          crosses ? (
            <>
              <View style={{ position: "absolute", left: x(shown.start) + THUMB / 2, right: THUMB / 2, height: 4, backgroundColor: c.primary }} />
              <View style={{ position: "absolute", left: THUMB / 2, width: x(shown.end), height: 4, backgroundColor: c.primary }} />
            </>
          ) : (
            <View style={{ position: "absolute", left: x(shown.start) + THUMB / 2, width: x(shown.end) - x(shown.start), height: 4, backgroundColor: c.primary }} />
          )
        ) : null}
        {width
          ? (["start", "end"] as const).map((which) => (
              <View
                key={which}
                {...(which === "start" ? startPan : endPan).panHandlers}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={`${label} ${which === "start" ? "from" : "until"}`}
                accessibilityValue={{ text: formatMinutes(shown[which]) }}
                accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                onAccessibilityAction={(e) => nudge(which, e.nativeEvent.actionName === "increment" ? STEP : -STEP)}
                hitSlop={10}
                style={{
                  position: "absolute",
                  left: x(shown[which]),
                  width: THUMB,
                  height: THUMB,
                  borderRadius: THUMB / 2,
                  backgroundColor: c.surface,
                  borderWidth: 2,
                  borderColor: c.primary,
                }}
              />
            ))
          : null}
      </View>
      {typing ? <TypeTimes value={value} label={label} onDone={(next) => { setTyping(false); if (next) onChange(next); }} /> : null}
    </View>
  );
}

function TypeTimes({ value, label, onDone }: { value: TimeWindow; label: string; onDone: (next: TimeWindow | null) => void }) {
  const { c } = useTheme();
  const [from, setFrom] = useState(formatMinutes(value.start));
  const [until, setUntil] = useState(formatMinutes(value.end));
  const start = parseTimeOfDay(from);
  const end = parseTimeOfDay(until);
  const valid = start !== null && end !== null && start !== end;
  const box = { flex: 1, minHeight: 40, borderWidth: 1, borderColor: c.border, borderRadius: radius.sm, paddingHorizontal: space.sm, color: c.text, backgroundColor: c.surface };
  return (
    <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}>
      <TextInput accessibilityLabel={`${label} from`} value={from} onChangeText={setFrom} style={box} autoCapitalize="none" />
      <Text style={{ color: c.textMuted }}>to</Text>
      <TextInput accessibilityLabel={`${label} until`} value={until} onChangeText={setUntil} style={box} autoCapitalize="none" />
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: !valid }} disabled={!valid} onPress={() => onDone(valid ? { start: start % 1440, end: end === 0 ? 1440 : end } : null)} hitSlop={8}>
        <Text style={{ fontWeight: "700", color: valid ? c.primary : c.textMuted }}>Set</Text>
      </Pressable>
    </View>
  );
}
