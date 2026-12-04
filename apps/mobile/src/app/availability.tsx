import { View } from "react-native";
import { AVAILABILITY_PRIVACY, AvailabilitySetup, useAvailability, useSaveAvailability } from "@/components/availability-setup";
import { PhoneCalendars } from "@/components/phone-calendars";
import { Body, Button, Card, ErrorState, Loading, Screen, Title } from "@/components/ui";
import { space } from "@/lib/theme";

/** Settings > Calendar & availability: the one full page for "Possible times". */
export default function AvailabilityScreen() {
  const { data, error, isPending, refetch } = useAvailability();
  const save = useSaveAvailability();
  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  return (
    <Screen>
      <View style={{ gap: space.xs }}>
        <Title style={{ fontSize: 26 }}>Calendar & availability</Title>
        <Body muted>When you text someone, see times you&rsquo;re free and offer them in one tap.</Body>
      </View>
      {!data.setupDone ? (
        <Card style={{ padding: space.lg, gap: space.md }}>
          <Body>Weekdays 5-9pm, weekends 10am-8pm, a 15-minute gap around events. You can change any of it below.</Body>
          <Button icon="checkmark" label="Show when I'm free" loading={save.isPending} onPress={() => save.mutate({ setupDone: true })} />
        </Card>
      ) : null}
      <AvailabilitySetup settings={data} calendars={<PhoneCalendars />} />
      <Body muted style={{ fontSize: 13 }}>{AVAILABILITY_PRIVACY}</Body>
      {data.setupDone ? <Button variant="secondary" label="Turn off" onPress={() => save.mutate({ setupDone: false })} /> : null}
    </Screen>
  );
}
