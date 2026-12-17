"use client";

import type { SchedulePage, ScheduleRecord } from "eve/schedules";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import useSWR, { SWRConfig, useSWRConfig } from "swr";

export const schedulePath = "/eve/v1/schedules";
const Account = createContext<string | null>(null);
const config = { provider: () => new Map() };
const subscribeToHydration = () => () => {};

export function ScheduleCacheProvider({
  accountId,
  children,
}: {
  accountId: string;
  children: ReactNode;
}) {
  return (
    <Account value={accountId}>
      <SWRConfig key={accountId} value={config}>
        {children}
      </SWRConfig>
    </Account>
  );
}

// Full-page navigations discard SWR's memory cache. Keep only the list
// projection in this tab, and never restore another account's schedules.
const storageKey = "dashboard:schedules:v1";
function readSnapshot(accountId: string): SchedulePage | undefined {
  try {
    const snapshot = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (snapshot?.accountId === accountId && Array.isArray(snapshot.page?.data))
      return snapshot.page;
  } catch {
    // Storage may be unavailable or cleared.
  }
}

export async function loadSchedules(cursor?: string, count = 0) {
  const url = new URL(schedulePath, window.location.origin);
  const data: ScheduleRecord[] = [];
  let nextCursor = cursor ?? null;
  do {
    if (nextCursor) url.searchParams.set("cursor", nextCursor);
    const response = await fetch(url, { cache: "no-store" });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error("Couldn’t load schedules.");
    const next: SchedulePage = await response.json();
    data.push(...next.data);
    nextCursor = next.cursor;
  } while (nextCursor && data.length < count);
  return { data, cursor: nextCursor };
}

export function useScheduleCache() {
  const accountId = useContext(Account);
  if (!accountId)
    throw new Error("ScheduleList requires ScheduleCacheProvider");
  const { cache } = useSWRConfig();
  const [snapshot] = useState(() => readSnapshot(accountId));
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const {
    data: page,
    error,
    mutate,
  } = useSWR<SchedulePage | null>(
    schedulePath,
    () => {
      // Revalidate all previously visible pages together.
      const previous: SchedulePage | undefined =
        cache.get(schedulePath)?.data ?? snapshot;
      return loadSchedules(undefined, previous?.data.length);
    },
    {
      fallbackData: hydrated ? snapshot : undefined,
      shouldRetryOnError: false,
    },
  );

  useEffect(() => {
    if (page === undefined) return;
    try {
      if (page === null) sessionStorage.removeItem(storageKey);
      else
        sessionStorage.setItem(storageKey, JSON.stringify({ accountId, page }));
    } catch {
      // SWR's memory cache still works when storage is blocked or full.
    }
  }, [accountId, page]);

  return { page, mutate, loadFailed: Boolean(error) || page === null };
}
