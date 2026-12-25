// What serves each station, for the bulk tools of the curation API (02 §1.6):
// the routes that stop there and how often.
import { dayNumber, weekdayOf } from "./gtfs.ts";
import type { Network, Pattern } from "./patterns.ts";

export interface StationService {
  /** Route refs of every line that stops at the station, sorted. */
  lines: string[];
  /**
   * Departures on the busiest weekday. Each pattern with a schedule adds its
   * trip count spread over the days of its service period that its weekdays
   * allow. Absent when no pattern that stops here has a schedule.
   */
  departuresPerDay?: number;
}

/** Longest service period that is counted day by day (about 7 years, like the feed reader). */
const MAX_DAYS = 2_600;

function dayOf(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m === null
    ? null
    : dayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** Trips per day on the days the pattern runs, or null when it has no schedule. */
export function tripsPerServiceDay(p: Pattern): number | null {
  if (
    p.tripCount === null || p.weekdayMask === null ||
    p.serviceStart === null || p.serviceEnd === null
  ) return null;
  const first = dayOf(p.serviceStart);
  const last = dayOf(p.serviceEnd);
  if (first === null || last === null || last < first) return null;
  let days = 0;
  for (let d = first; d <= Math.min(last, first + MAX_DAYS); d++) {
    if ((p.weekdayMask >> weekdayOf(d)) & 1) days++;
  }
  return days === 0 ? null : p.tripCount / days;
}

export function stationServices(
  network: Network,
  stationCount: number,
): StationService[] {
  const lines: Set<string>[] = Array.from(
    { length: stationCount },
    () => new Set<string>(),
  );
  // Departures per weekday (Monday = 0), only for stations with a schedule.
  const weekdays = new Map<number, number[]>();
  for (const pattern of network.patterns) {
    const line = network.lines[pattern.line]!;
    const perDay = tripsPerServiceDay(pattern);
    pattern.stations.forEach((s, i) => {
      if (pattern.stops[i] !== "1") return;
      for (const ref of line.refs) lines[s]!.add(ref);
      if (perDay === null) return;
      let days = weekdays.get(s);
      if (days === undefined) weekdays.set(s, days = [0, 0, 0, 0, 0, 0, 0]);
      for (let w = 0; w < 7; w++) {
        if ((pattern.weekdayMask! >> w) & 1) days[w]! += perDay;
      }
    });
  }
  return lines.map((set, s) => {
    const days = weekdays.get(s);
    return {
      lines: [...set].sort(),
      ...(days === undefined
        ? {}
        : { departuresPerDay: Math.round(Math.max(...days) * 100) / 100 }),
    };
  });
}
