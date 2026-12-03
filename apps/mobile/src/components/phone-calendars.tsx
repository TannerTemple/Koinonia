import { View } from "react-native";
import { Body, Label } from "@/components/ui";

/** Which calendars count as busy. Filled in by the phone calendar reader (phase 2). */
export function PhoneCalendars() {
  return (
    <View>
      <Label>Calendars that count as busy</Label>
      <Body muted style={{ fontSize: 13 }}>Connect your calendar from the message screen.</Body>
    </View>
  );
}
