import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Linking, Switch, Text, View } from "react-native";
import { Body, Button, Chip, ChipRow, Label } from "@/components/ui";
import { SUPPORT_MESSAGE, askPermission, calendarSupport, listCalendars, loadChoices, saveChoices } from "@/lib/phone-calendar";
import { countsByDefault, meetupCalendar, type CalendarChoices } from "@/lib/phone-calendar-map";
import { useInvalidatePhoneCalendar, usePhonePermission } from "@/lib/possible-times";
import { space, useTheme } from "@/lib/theme";

/** Explains the permission first, then asks. Used on the settings page and in the sheet. */
export function CalendarPermissionCard() {
  const support = calendarSupport();
  const permission = usePhonePermission();
  const qc = useQueryClient();
  if (support !== "ok") return <Body muted style={{ fontSize: 14 }}>{SUPPORT_MESSAGE[support]}</Body>;
  if (permission.data === "granted") return null;
  const denied = permission.data === "denied";
  return (
    <View style={{ gap: space.sm }}>
      <Body>
        To suggest times, the app looks at when you&rsquo;re busy in your iPhone calendar. It reads start and end times on your phone, and nothing from your calendar is uploaded.
      </Body>
      {denied ? (
        <Button variant="secondary" icon="settings-outline" label="Allow in iPhone Settings" onPress={() => void Linking.openSettings()} />
      ) : (
        <Button
          icon="calendar-outline"
          label="Use my calendar"
          onPress={async () => {
            await askPermission();
            await qc.invalidateQueries({ queryKey: ["phoneCalendar"] });
          }}
        />
      )}
    </View>
  );
}

/** Which calendars count as busy, and where confirmed meetups are written. Stored on the phone. */
export function PhoneCalendars() {
  const { c } = useTheme();
  const permission = usePhonePermission();
  const granted = calendarSupport() === "ok" && permission.data === "granted";
  const calendars = useQuery({ queryKey: ["phoneCalendar", "list"], queryFn: listCalendars, enabled: granted });
  const choices = useQuery({ queryKey: ["phoneCalendar", "choices"], queryFn: loadChoices, enabled: granted });
  const qc = useQueryClient();
  const reread = useInvalidatePhoneCalendar();

  const update = async (next: CalendarChoices) => {
    qc.setQueryData(["phoneCalendar", "choices"], next);
    await saveChoices(next);
    reread();
  };

  return (
    <View style={{ gap: space.md }}>
      <Label>Your calendar</Label>
      <CalendarPermissionCard />
      {granted && calendars.data && choices.data ? (
        <>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 14, fontWeight: "700", color: c.text }}>Calendars that count as busy</Text>
            {calendars.data.map((cal) => {
              const on = choices.data.overrides[cal.id] ?? countsByDefault(cal);
              return (
                <View key={cal.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 }}>
                  <Text style={{ flex: 1, color: c.text }} numberOfLines={1}>{cal.title}</Text>
                  <Switch
                    accessibilityLabel={`${cal.title} counts as busy`}
                    value={on}
                    onValueChange={(v) => void update({ ...choices.data, overrides: { ...choices.data.overrides, [cal.id]: v } })}
                  />
                </View>
              );
            })}
          </View>
          <View>
            <Text style={{ fontSize: 14, fontWeight: "700", color: c.text, marginBottom: 6 }}>Add meetups you confirm to</Text>
            <ChipRow>
              {calendars.data
                .filter((cal) => cal.allowsModifications !== false && countsByDefault(cal))
                .map((cal) => (
                  <Chip
                    key={cal.id}
                    label={cal.title}
                    selected={meetupCalendar(calendars.data, choices.data, null)?.id === cal.id && !!choices.data.meetupCalendarId}
                    onPress={() => void update({ ...choices.data, meetupCalendarId: cal.id })}
                  />
                ))}
            </ChipRow>
            <Body muted style={{ fontSize: 13, marginTop: space.xs }}>
              {choices.data.meetupCalendarId ? "Meetups always count as busy, whichever calendar they are in." : "Unless you pick one, your main calendar. Meetups always count as busy."}
            </Body>
          </View>
        </>
      ) : null}
    </View>
  );
}
