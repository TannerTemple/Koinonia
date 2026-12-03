import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Text, View } from "react-native";
import { useAvailability, useSaveAvailability } from "@/components/availability-setup";
import { Body, Button, Card, IconButton } from "@/components/ui";
import { space, useTheme } from "@/lib/theme";

/** One dismissible nudge on Today, until set up or dismissed. Never shown again after that. */
export function AvailabilityNudge({ hasPeople }: { hasPeople: boolean }) {
  const { c } = useTheme();
  const settings = useAvailability();
  const save = useSaveAvailability();
  if (!hasPeople || !settings.data || settings.data.setupDone || settings.data.homeNudgeDismissed) return null;
  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.sm }}>
        <Ionicons name="calendar-outline" size={22} color={c.primary} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: "700", fontSize: 16, color: c.text }}>Show when you&rsquo;re free to meet</Text>
          <Body muted style={{ fontSize: 14 }}>When you text someone, offer a few times from your calendar in one tap.</Body>
        </View>
        <IconButton icon="close" label="Dismiss" onPress={() => save.mutate({ homeNudgeDismissed: true })} />
      </View>
      <Button small variant="secondary" label="Set up" onPress={() => router.push("/availability")} />
    </Card>
  );
}
