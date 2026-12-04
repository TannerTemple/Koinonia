import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, Share, Switch, Text, View } from "react-native";
import { BRAND, inviteText, type Streak } from "@koinonia/shared";
import { Avatar, Body, Button, Card, Field, FormError, LegalLinks, Screen, SectionTitle, Title, fieldErrors, type IconName } from "@/components/ui";
import { WEB_URL, api } from "@/lib/api";
import { showDialog } from "@/lib/dialog";
import { useAuth, useUser } from "@/lib/auth";
import { useAction, useHome, useRefresh } from "@/lib/hooks";
import { useReminderPermission } from "@/components/reminders";
import { space, useTheme } from "@/lib/theme";

function StreakCard({ icon, label, streak }: { icon: IconName; label: string; streak: Streak }) {
  const { c } = useTheme();
  return (
    <Card style={{ flex: 1, padding: space.lg, gap: space.xs }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.goldSoft, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={20} color={c.gold} />
      </View>
      <Text style={{ fontSize: 30, fontWeight: "800", color: c.text, fontVariant: ["tabular-nums"] }}>
        {streak.current}
        <Text style={{ fontSize: 15, fontWeight: "600", color: c.textMuted }}> {streak.current === 1 ? "day" : "days"}</Text>
      </Text>
      <Text style={{ fontSize: 14, fontWeight: "700", color: c.text }}>{label}</Text>
      <Text style={{ fontSize: 13, color: c.textMuted }}>
        Best {streak.longest}. {streak.doneToday ? "Done for today." : streak.current > 0 ? "Keep it alive today." : "Start today."}
      </Text>
    </Card>
  );
}

function ToggleRow({ label, description, value, onChange, disabled }: { label: string; description: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: c.text }}>{label}</Text>
        <Text style={{ fontSize: 13, lineHeight: 18, color: c.textMuted }}>{description}</Text>
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: c.primary }} />
    </View>
  );
}

export default function ProfileScreen() {
  const { c } = useTheme();
  const user = useUser();
  const { signOut, setUser } = useAuth();
  const { data: home, refetch } = useHome();
  // Pulling to refresh also picks up an email confirmed from the link in a browser.
  const refresh = useRefresh(refetch, async () => setUser(await api.me.get()));
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? "");
  const reminders = useReminderPermission();
  const notifications = reminders.permission === "on";

  const save = useAction(() => api.me.update({ name, phone }));
  const prefs = useAction((input: { discoverable?: boolean; digestEnabled?: boolean }) => api.me.update(input));
  const resend = useAction(api.auth.resendVerification);

  const turnOnNotifications = async () => {
    if (await reminders.turnOn()) return;
    showDialog("Notifications are off", `Turn them on for ${BRAND.name} in Settings to get reminders.`, [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: () => void Linking.openSettings() },
    ]);
  };

  const copyCalendar = async () => {
    // The link is only ever shown when it is made, so copying means making a fresh one.
    const make = async () => {
      try {
        const { url } = await api.me.createCalendarFeed();
        if (url) await Clipboard.setStringAsync(url);
        showDialog("Calendar link copied", "In the Calendar app: Calendars → Add Calendar → Add Subscription Calendar, then paste. Keep the link private.");
      } catch {
        showDialog("Couldn't get the link", "Check your connection and try again.");
      }
    };
    try {
      const { active } = await api.me.calendarFeed();
      if (!active) return await make();
      showDialog("Make a new calendar link?", "You already have one. For safety it can't be shown again, so this makes a new link and the old one stops working.", [
        { text: "Cancel", style: "cancel" },
        { text: "Make new link", onPress: () => void make() },
      ]);
    } catch {
      showDialog("Couldn't get the link", "Check your connection and try again.");
    }
  };

  return (
    <Screen topInset keyboard {...refresh}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Avatar name={user.name} size={56} />
        <View style={{ flex: 1 }}>
          <Title style={{ fontSize: 26 }}>{user.name}</Title>
          <Body muted>{user.email}</Body>
        </View>
      </View>

      {user.emailVerified ? null : (
        <Card style={{ padding: space.lg, gap: space.sm }}>
          <Text style={{ fontSize: 16, fontWeight: "700", color: c.text }}>Confirm your email</Text>
          <Body muted style={{ fontSize: 14 }}>
            {resend.isSuccess ? `A new email is on its way to ${user.email}.` : `We sent a link and a code to ${user.email}. Confirming lets you reset your password if you ever forget it.`}
          </Body>
          <FormError error={resend.error} />
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button small label="Enter code" style={{ flex: 1 }} onPress={() => router.push("/verify-email")} />
            <Button small variant="secondary" label={resend.isSuccess ? "Sent" : "Resend email"} style={{ flex: 1 }} loading={resend.isPending} disabled={resend.isSuccess} onPress={() => resend.mutate(undefined)} />
          </View>
        </Card>
      )}

      {home ? (
        <View>
          <SectionTitle tone="gold">Your streaks</SectionTitle>
          <View style={{ flexDirection: "row", gap: space.md }}>
            <StreakCard icon="flame" label="Reach-out streak" streak={home.streaks.reachOut} />
            <StreakCard icon="heart" label="Prayer streak" streak={home.streaks.prayer} />
          </View>
        </View>
      ) : null}

      <View>
        <SectionTitle>Reminders</SectionTitle>
        <Card>
          <ToggleRow
            label="Notifications on this iPhone"
            description="One reminder on the day someone is due (9am unless you pick another time for them), and for your note follow-ups."
            value={notifications}
            onChange={(v) => (v ? void turnOnNotifications() : showDialog("Turn off in Settings", `To stop reminders, turn off notifications for ${BRAND.name} in Settings.`, [{ text: "OK" }, { text: "Open Settings", onPress: () => void Linking.openSettings() }]))}
          />
          <View style={{ height: 1, backgroundColor: c.border }} />
          <ToggleRow
            label="Daily email summary"
            description="A morning email listing who to reach out to."
            value={user.digestEnabled}
            disabled={prefs.isPending}
            onChange={(v) => prefs.mutate({ digestEnabled: v }, { onSuccess: setUser })}
          />
          <View style={{ height: 1, backgroundColor: c.border }} />
          <ToggleRow
            label="Let friends find me"
            description="Other members can find you by name, email or phone."
            value={user.discoverable}
            disabled={prefs.isPending}
            onChange={(v) => prefs.mutate({ discoverable: v }, { onSuccess: setUser })}
          />
        </Card>
        <Button variant="secondary" icon="time-outline" label="Calendar & availability" style={{ marginTop: space.md }} onPress={() => router.push("/availability")} />
        <Button variant="secondary" icon="calendar-outline" label="Add reach-outs to my calendar" onPress={() => void copyCalendar()} />
      </View>

      <View style={{ gap: space.md }}>
        <SectionTitle>Profile</SectionTitle>
        <Field label="Name" value={name} onChangeText={setName} error={fieldErrors(save.error).name} maxLength={80} />
        <Field label="Phone" value={phone} onChangeText={setPhone} error={fieldErrors(save.error).phone} keyboardType="phone-pad" />
        <Body muted style={{ fontSize: 13 }}>Timezone: {user.timezone}</Body>
        <FormError error={save.error} />
        <Button variant="secondary" label={save.isSuccess ? "Saved" : "Save profile"} loading={save.isPending} disabled={!name.trim()} onPress={() => save.mutate(undefined, { onSuccess: setUser })} />
      </View>

      <View style={{ gap: space.md }}>
        <SectionTitle>Help</SectionTitle>
        <Button variant="secondary" icon="person-add-outline" label="Invite a friend" onPress={() => void Share.share({ message: inviteText(WEB_URL) }).catch(() => undefined)} />
        <Button variant="secondary" icon="chatbubble-ellipses-outline" label="Send feedback or report a problem" onPress={() => router.push("/feedback")} />
      </View>

      <View style={{ gap: space.md }}>
        <SectionTitle tone="danger">Account</SectionTitle>
        <Button variant="secondary" icon="download-outline" label="Export my data" onPress={() => router.push("/export")} />
        <Button variant="secondary" icon="log-out-outline" label="Sign out" onPress={() => void signOut()} />
        <Button variant="danger" label="Delete my account" onPress={() => router.push("/delete-account")} />
        <LegalLinks webUrl={WEB_URL} />
      </View>
    </Screen>
  );
}
