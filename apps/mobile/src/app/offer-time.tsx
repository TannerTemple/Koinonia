import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { addDays, parseTimeOfDay, wallToInstant, type FreeBlock } from "@koinonia/shared";
import { DateField } from "@/components/date-field";
import { PossibleTimesSection } from "@/components/possible-times";
import { Body, Button, ErrorState, Field, FormError, Loading, Screen, Title } from "@/components/ui";
import { showDialog } from "@/lib/dialog";
import { useAction, useToday } from "@/lib/hooks";
import { confirmMeetup, useOffers, useServerBusy } from "@/lib/offers";
import { deviceTimeZone, usePossibleTimes } from "@/lib/possible-times";
import { space } from "@/lib/theme";

/** "Other time": pick another free time, or type the one you agreed. */
export default function OfferTimeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const offers = useOffers();
  const offer = offers.data?.find((o) => o.id === id);
  const server = useServerBusy(offer?.contactId);
  const times = usePossibleTimes(server.alsoBusy);
  const today = useToday();
  const [picked, setPicked] = useState<FreeBlock[]>([]);
  const [day, setDay] = useState(today);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const confirm = useAction((slot: { start: string; end: string }) => confirmMeetup(offer!, slot));
  // (this screen stays mounted until router.back(), so mutate callbacks are safe here)

  if (offers.isPending) return <Loading />;
  if (offers.error) return <ErrorState error={offers.error} onRetry={() => void offers.refetch()} />;
  if (!offer) return <Screen><Body>This offer has closed.</Body></Screen>;

  const first = offer.contactName.split(" ")[0] ?? offer.contactName;
  const tz = deviceTimeZone();
  const s = parseTimeOfDay(from);
  const e = parseTimeOfDay(until);
  const typed = s !== null && e !== null && e !== s ? { start: wallToInstant(day, s, tz), end: e > s ? wallToInstant(day, e, tz) : wallToInstant(addDays(day, 1), e, tz) } : null;
  const chosen = picked[0] ? { start: picked[0].start, end: picked[0].end } : typed;

  return (
    <Screen keyboard>
      <View style={{ gap: space.xs }}>
        <Title style={{ fontSize: 26 }}>Another time with {first}</Title>
        <Body muted>Pick one of your free times, or enter the time you agreed.</Body>
      </View>
      <PossibleTimesSection times={times} selected={picked} onToggle={(b) => setPicked((cur) => (cur[0]?.start === b.start ? [] : [b]))} max={1} heldElsewhere={server.heldElsewhere} />
      <DateField label="Or a day" value={day} onChange={(d) => { setDay(d ?? today); setPicked([]); }} today={today} minDay={today} />
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Field label="From" value={from} onChangeText={(t) => { setFrom(t); setPicked([]); }} placeholder="6pm" autoCapitalize="none" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Until" value={until} onChangeText={(t) => { setUntil(t); setPicked([]); }} placeholder="8pm" autoCapitalize="none" />
        </View>
      </View>
      <FormError error={confirm.error} />
      <Button
        icon="checkmark"
        label="Confirm"
        disabled={!chosen}
        loading={confirm.isPending}
        onPress={() =>
          chosen &&
          confirm.mutate(
            { start: new Date(chosen.start).toISOString(), end: new Date(chosen.end).toISOString() },
            {
              onSuccess: ({ inCalendar }) => {
                router.back();
                if (inCalendar) showDialog("Confirmed", "It's in your calendar.");
              },
            },
          )
        }
      />
    </Screen>
  );
}
