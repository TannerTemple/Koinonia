import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { formatBlock, type OfferView } from "@koinonia/shared";
import { Body, Button, Card, Chip, ChipRow, TextAction } from "@/components/ui";
import { api } from "@/lib/api";
import { showDialog } from "@/lib/dialog";
import { useAction } from "@/lib/hooks";
import { confirmMeetup, useOffers } from "@/lib/offers";
import { deviceTimeZone } from "@/lib/possible-times";
import { space, useTheme } from "@/lib/theme";

/** "Did Sam reply?": one card per person with an open offer, until it is answered or expires. */
export function OfferCards() {
  const offers = useOffers();
  const now = Date.now();
  const visible = (offers.data ?? []).filter((o) => !o.snoozedUntil || Date.parse(o.snoozedUntil) <= now);
  if (!visible.length) return null;
  return (
    <View style={{ gap: space.md }}>
      {visible.map((o) => (
        <OfferCard key={o.id} offer={o} />
      ))}
    </View>
  );
}

function OfferCard({ offer }: { offer: OfferView }) {
  const { c } = useTheme();
  const tz = deviceTimeZone();
  const first = offer.contactName.split(" ")[0] ?? offer.contactName;
  const [busy, setBusy] = useState(false);
  const decline = useAction(() => api.offers.decline(offer.id));
  const snooze = useAction(() => api.offers.snooze(offer.id));
  const qc = useQueryClient();
  // Awaited directly: the card disappears once confirmed, and the message must still show.
  const pick = async (slot: { start: string; end: string }) => {
    setBusy(true);
    try {
      const { inCalendar } = await confirmMeetup(offer, slot);
      showDialog("See you then", `${formatBlock({ start: Date.parse(slot.start), end: Date.parse(slot.end) }, tz, Date.now())} with ${first}.${inCalendar ? " It's in your calendar." : ""}`);
      void qc.invalidateQueries();
    } catch (e) {
      showDialog("Couldn't confirm that", e instanceof Error ? e.message : undefined);
      setBusy(false);
    }
  };
  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <Text style={{ fontSize: 17, fontWeight: "800", color: c.text }}>Did {first} reply?</Text>
      <Body muted style={{ fontSize: 14 }}>Tap the time that works to confirm it.</Body>
      <ChipRow>
        {offer.slots.map((s) => (
          <Chip key={s.start} label={formatBlock({ start: Date.parse(s.start), end: Date.parse(s.end) }, tz, Date.now())} selected={false} onPress={() => !busy && void pick(s)} />
        ))}
      </ChipRow>
      <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
        <Button small variant="secondary" label="Other time" onPress={() => router.push(`/offer-time?id=${offer.id}`)} />
        <Button small variant="secondary" label="Didn't work out" loading={decline.isPending} onPress={() => decline.mutate(undefined)} />
      </View>
      <TextAction label="Ask me tomorrow" onPress={() => snooze.mutate(undefined)} disabled={snooze.isPending} />
    </Card>
  );
}
