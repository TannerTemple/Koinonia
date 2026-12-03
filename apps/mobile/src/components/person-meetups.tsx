import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { formatBlock, meetupTitle } from "@koinonia/shared";
import { SectionTitle, TextAction } from "@/components/ui";
import { api } from "@/lib/api";
import { showDialog } from "@/lib/dialog";
import { useAction } from "@/lib/hooks";
import { deviceTimeZone } from "@/lib/possible-times";
import { space, useTheme } from "@/lib/theme";

/** Meetups with this person, newest first. Hidden when there are none. */
export function PersonMeetups({ contactId, firstName }: { contactId: string; firstName: string }) {
  const { c } = useTheme();
  const meetups = useQuery({ queryKey: ["meetups", contactId], queryFn: () => api.meetups.list({ contactId }) });
  const remove = useAction((id: string) => api.meetups.delete(id));
  if (!meetups.data?.length) return null;
  const tz = deviceTimeZone();
  const now = Date.now();
  return (
    <View>
      <SectionTitle count={meetups.data.length}>Meetups</SectionTitle>
      <View style={{ gap: space.sm }}>
        {meetups.data.map((m) => (
          <View key={m.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
            <Text style={{ flex: 1, color: c.text }}>
              {meetupTitle(m.activity, firstName)} · {formatBlock({ start: Date.parse(m.start), end: Date.parse(m.end) }, tz, now)}
              {Date.parse(m.end) < now ? "" : " (coming up)"}
            </Text>
            {Date.parse(m.end) > now ? (
              <TextAction
                label="Cancel"
                accessibilityLabel={`Cancel ${meetupTitle(m.activity, firstName)}`}
                onPress={() =>
                  showDialog("Cancel this meetup?", "It is removed here and no longer counts as busy. Remove it from your calendar app too.", [
                    { text: "Keep", style: "cancel" },
                    { text: "Cancel meetup", style: "destructive", onPress: () => remove.mutate(m.id) },
                  ])
                }
              />
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}
