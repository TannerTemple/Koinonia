import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { computeFreeBlocks, type FreeBlocksResult } from "@koinonia/shared";
import { useAvailability } from "@/components/availability-setup";
import { calendarSupport, loadChoices, permissionState, readBusy, type CalendarSupport, type PermissionState } from "@/lib/phone-calendar";

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export type PossibleTimes =
  | { state: "loading" }
  | { state: "not-set-up" }
  | { state: "unsupported"; support: Exclude<CalendarSupport, "ok"> }
  | { state: "needs-permission"; permission: PermissionState }
  | { state: "error"; error: unknown; refresh: () => void }
  | { state: "ready"; result: FreeBlocksResult; checkedAt: number; refresh: () => void; refreshing: boolean };

export const usePhonePermission = () =>
  useQuery({ queryKey: ["phoneCalendar", "permission"], queryFn: permissionState, enabled: calendarSupport() === "ok" });

/**
 * Free times from the phone's calendar. Busy intervals live only in this query's memory
 * (never persisted); `alsoBusy` adds held offers and confirmed meetups from the server.
 */
export function usePossibleTimes(alsoBusy: { start: number; end: number }[] = []): PossibleTimes {
  // Held offers and meetups come from the server; calendar content never goes there.
  const settings = useAvailability();
  const support = calendarSupport();
  const permission = usePhonePermission();
  const granted = permission.data === "granted";
  const busy = useQuery({
    queryKey: ["phoneCalendar", "busy"],
    queryFn: async () => ({ busy: await readBusy(await loadChoices()), at: Date.now() }),
    enabled: support === "ok" && granted && !!settings.data?.setupDone,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
  });
  const key = JSON.stringify(alsoBusy);
  const result = useMemo(
    () => (busy.data && settings.data ? computeFreeBlocks(busy.data.busy, settings.data.prefs, Date.now(), { timeZone: deviceTimeZone(), alsoBusy }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy.data, settings.data, key],
  );

  if (settings.isPending) return { state: "loading" };
  if (!settings.data?.setupDone) return { state: "not-set-up" };
  if (support !== "ok") return { state: "unsupported", support };
  if (permission.isPending) return { state: "loading" };
  if (!granted) return { state: "needs-permission", permission: permission.data ?? "undetermined" };
  const refresh = () => void busy.refetch();
  if (busy.error) return { state: "error", error: busy.error, refresh };
  if (!busy.data || !result) return { state: "loading" };
  return { state: "ready", result, checkedAt: busy.data.at, refresh, refreshing: busy.isFetching };
}

/** After the calendar choices change, read again. */
export function useInvalidatePhoneCalendar() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ["phoneCalendar"] });
}

export function checkedAgo(at: number, now = Date.now()): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "Checked just now";
  if (min < 60) return `Checked ${min} min ago`;
  const h = Math.floor(min / 60);
  return `Checked ${h} hour${h === 1 ? "" : "s"} ago`;
}
