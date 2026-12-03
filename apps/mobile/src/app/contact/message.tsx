import * as Clipboard from "expo-clipboard";
import { useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform, Share, Text, View } from "react-native";
import { ACTIVITIES, buildAvailabilityMessage, formatBlock, smsLink, type ActivityKey, type FreeBlock } from "@koinonia/shared";
import { useAvailability } from "@/components/availability-setup";
import { PossibleTimesSection } from "@/components/possible-times";
import { Body, Button, Card, Chip, ChipRow, ErrorState, Field, Label, Loading, Screen, TextAction, Title } from "@/components/ui";
import { showDialog } from "@/lib/dialog";
import { api } from "@/lib/api";
import { useContact } from "@/lib/hooks";
import { planReplyCheck } from "@/lib/notifications";
import { useServerBusy } from "@/lib/offers";
import { deviceTimeZone, usePossibleTimes } from "@/lib/possible-times";
import { space, useTheme } from "@/lib/theme";

/**
 * "Text Sam": pick times you're free, an activity, and send. Send opens Messages with the
 * number and words filled in; nothing is sent by the app itself.
 */
export default function MessageScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { data: contact, error, isPending, refetch } = useContact(id);
  const settings = useAvailability();
  const server = useServerBusy(id, !!settings.data?.setupDone);
  const times = usePossibleTimes(server.alsoBusy);
  const qc = useQueryClient();
  // Opening Messages proves nothing was sent: ask when they come back.
  const awaiting = useRef(false);
  const askRef = useRef<() => void>(() => undefined);
  const [selected, setSelected] = useState<FreeBlock[]>([]);
  const [activity, setActivity] = useState<ActivityKey | null>(null);
  const [withName, setWithName] = useState(true);
  const [text, setText] = useState<string | null>(null); // null = still the generated sentence

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && awaiting.current) {
        awaiting.current = false;
        askRef.current();
      }
    });
    return () => sub.remove();
  }, []);

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;

  const first = contact.name.split(" ")[0] ?? contact.name;
  const tz = deviceTimeZone();
  const max = settings.data?.prefs.maxPerMessage ?? 3;
  const sorted = [...selected].sort((a, b) => a.start - b.start);
  const generated = buildAvailabilityMessage({ times: sorted.map((b) => formatBlock(b, tz, Date.now())), activity, name: withName ? first : null });
  const body = text ?? generated;
  const edited = text !== null && text !== generated;
  const latestNote = [...contact.notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  const toggle = (b: FreeBlock) =>
    setSelected((cur) => (cur.some((s) => s.start === b.start) ? cur.filter((s) => s.start !== b.start) : cur.length >= max ? cur : [...cur, b]));

  const markSent = async () => {
    await api.contacts.reachOut(contact.id, { channel: "TEXT" });
    if (sorted.length) {
      await api.offers.create(contact.id, { slots: sorted.map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() })), activity });
      await planReplyCheck(new Date(Date.now() + 24 * 3_600_000)).catch(() => undefined);
    }
    await qc.invalidateQueries();
    router.back();
  };
  askRef.current = () =>
    showDialog(`Sent to ${first}?`, sorted.length ? `If yes, the times you offered are held for ${first} for a while.` : undefined, [
      { text: "No", style: "cancel" },
      { text: "Yes", onPress: () => void markSent().catch((e: unknown) => showDialog("Couldn't save that", e instanceof Error ? e.message : undefined)) },
    ]);

  const send = async () => {
    if (!contact.phone) return;
    const link = smsLink(contact.phone, body, Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web");
    if (Platform.OS === "web") {
      await Clipboard.setStringAsync(body).catch(() => undefined);
      showDialog("Message copied", "Paste it into your messages. If this device can text, the link opens Messages too.", [
        { text: "Open Messages", onPress: () => void Linking.openURL(link).catch(() => undefined).finally(() => askRef.current()) },
        { text: "Done", style: "cancel", onPress: () => askRef.current() },
      ]);
      return;
    }
    awaiting.current = true;
    await Linking.openURL(link).catch(async () => {
      await Share.share({ message: body });
    });
  };

  return (
    <Screen keyboard>
      <View style={{ gap: space.xs }}>
        <Title style={{ fontSize: 26 }}>Text {first}</Title>
        <Body muted>Offer a few times you&rsquo;re free. You can change every word before it&rsquo;s sent.</Body>
      </View>

      <PossibleTimesSection times={times} selected={selected} onToggle={toggle} max={max} heldElsewhere={server.heldElsewhere} />

      <View>
        <Label>What would you like to do?</Label>
        <ChipRow>
          {ACTIVITIES.map((a) => (
            <Chip key={a.key} label={a.label} selected={activity === a.key} onPress={() => setActivity((cur) => (cur === a.key ? null : a.key))} />
          ))}
          <Chip label={`Say "Hi ${first}"`} selected={withName} onPress={() => setWithName((v) => !v)} />
        </ChipRow>
      </View>

      {latestNote ? (
        <Card style={{ padding: space.lg, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "700", color: c.textMuted }}>Your latest note about {first}</Text>
          <Body numberOfLines={3}>{latestNote.body}</Body>
        </Card>
      ) : null}

      <Field label="Message" value={body} onChangeText={setText} multiline maxLength={1000} placeholder={`Hi ${first}!`} />
      {edited ? <TextAction label="Rewrite with my picks" onPress={() => setText(null)} /> : null}

      {contact.phone ? (
        <Button icon="chatbubble" label={Platform.OS === "web" ? "Copy and open Messages" : "Send in Messages"} disabled={!body.trim()} onPress={() => void send()} />
      ) : (
        <Body muted>Add {first}&rsquo;s phone number to text them from here.</Body>
      )}
    </Screen>
  );
}
