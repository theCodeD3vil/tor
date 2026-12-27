// Types shared by the backend (backend/) and the popover page (src/).

export type Period = "today" | "7d" | "30d";
export type StatsRange = 7 | 30 | 90;

/** bytes (or bytes/s), downloaded and uploaded */
export interface Traffic {
  down: number;
  up: number;
}

/** one 5 s bucket of the live chart; `id` is stable so bars can animate sliding left */
export interface SeriesPoint extends Traffic {
  id: number;
}

/** pushed to the page every second as the "stats" event while the popover is open */
export interface Snapshot {
  rate: Traffic;
  /** everything transferred so far today (bytes) */
  today: Traffic;
  series: SeriesPoint[];
}

/** `icon` is a data URL; the backend sends each one only once, so it is often absent */
export interface TopApp extends Traffic {
  name: string;
  /** .app bundle path when this row is a real app; empty for System & CLI and agents */
  bundle?: string;
  /** whether this app transferred data recently */
  active?: boolean;
  /** data URL, sent once, then left out */
  icon?: string | null;
  /** identifies the icon contents so the page can acknowledge receiving them */
  iconRevision?: number;
}

/** icon-cache and list identity: two bundles can share a display name */
export function appId(app: { name: string; bundle?: string }): string {
  return app.bundle || app.name;
}

/** pushed as the "apps" event and returned by getApps */
export interface AppsPayload {
  period: Period;
  apps: TopApp[];
}

/** one calendar day, `day` is local "YYYY-MM-DD" */
export interface DayUsage extends Traffic {
  day: string;
}

export interface Stats {
  days: DayUsage[];
  totals: Traffic;
  busiest: DayUsage | null;
  topApp: TopApp | null;
  /** average over the days that actually recorded traffic */
  avgPerDay: number;
}

/** day → app name → totals; what the SQLite history loads into memory */
export interface AppEntry extends Traffic {
  bundle: string;
  /** display name; absent on rows loaded before it was stored, where the map key is the name */
  name?: string;
}
export type DailyUsage = Record<string, Record<string, AppEntry>>;

/** one app_usage row */
export interface UsageRow extends Traffic {
  day: string;
  app: string;
  bundle: string;
}

/** whether macOS opens Tor at login. "requires-approval": it was turned off in System
 *  Settings, and only there can it be allowed again. "unsupported": a development build */
export type LoginStatus = "enabled" | "disabled" | "requires-approval" | "unsupported";

/** where the app stands on updates; `lastChecked` is a ms timestamp */
export interface UpdateStatus {
  state: "idle" | "up-to-date" | "available" | "unsupported" | "error";
  current: string;
  latest: string | null;
  notes: string | null;
  lastChecked: number | null;
}

/** bytes received so far; `total` is null when the server sends no size */
export interface UpdateProgress {
  received: number;
  total: number | null;
}

/** everything the popover's home page shows */
export interface PopoverContent {
  traffic: Snapshot;
  apps: AppsPayload;
  /** left out while the page's own copy is recent enough */
  stats?: { days: StatsRange; stats: Stats };
}
/** "popover-draw": draw this while hidden, then confirm the token with popoverReady */
export interface PopoverDraw extends PopoverContent {
  token: number;
}
/** "popover-shown": the popover is on screen; popoverFirstFrame answers with the id */
export interface PopoverShown extends PopoverContent {
  id: number;
}
