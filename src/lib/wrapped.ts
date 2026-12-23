// The Great Check In Wrapped: one person's year, then the group's, worked out
// from data the club already has. Pure and read-only: no React, no I/O.
import { lifetimeStats } from "./challenges.ts";
import type { WeekSummary } from "./game.ts";
import { computeRun } from "./programs.ts";
import { firstToGoal } from "./season.ts";
import type { AppData, Challenge, ChallengeLog, CheckIn, Player } from "./types.ts";
import { addDays, dayIndex, localDate, weekStartOf } from "./week.ts";

/** Which year gets wrapped, and the first and last day it's on Home (club time). */
export const WRAPPED = { year: 2026, opens: "2027-01-01", closes: "2027-01-07" };

/** Is it Wrapped week? `today` is the club's date, YYYY-MM-DD. */
export function wrappedIsOn(today: string): boolean {
  return today >= WRAPPED.opens && today <= WRAPPED.closes;
}

/**
 * The first day of the year someone could have checked in: the day they made
 * their account, or January 1 if they were already here. Null if they joined
 * after the year was over (nothing to wrap).
 */
export function firstPossibleDay(player: Player, year: number, tz: string): string | null {
  const joined = localDate(player.createdAt, tz);
  if (joined > `${year}-12-31`) return null;
  return joined > `${year}-01-01` ? joined : `${year}-01-01`;
}

export type Run = { length: number; from: string; to: string };
export type ChallengeTotal = { challenge: Challenge; total: number };

export type PersonYear = {
  player: Player;
  /** First and last day that count for them. */
  from: string;
  to: string;
  /** Days they could have checked in. */
  possible: number;
  /** Days they did, oldest first. */
  days: string[];
  /** Share of possible days, 0–100. */
  pct: number;
  /** Every check-in, including second ones on the same day. */
  checkIns: number;
  /** Days with more than one check-in. */
  doubleDays: number;
  /** Days gone per weekday, Monday first. */
  weekdays: number[];
  /** The weekday(s) they went most (0 = Monday). Empty if they never went. */
  topWeekdays: number[];
  /** When they go. Leaves out check-ins the admin added by hand, which have no real clock time. */
  clock: { usual: number; earliest: string; latest: string; count: number } | null;
  /** Gyms by check-ins, most first. */
  gyms: { name: string; count: number }[];
  /** Who they were at the same gym with, on the same day, most often. */
  buddy: { player: Player; days: number } | null;
  /** Most days in a row. */
  longestRun: Run | null;
  biggestWeek: { weekStart: string; count: number } | null;
  /** Month (0–11) with the most days gone. */
  biggestMonth: { month: number; days: number } | null;
  /** Weekly goals over weeks that finished inside the year. Paused weeks don't count. */
  weeksHit: number;
  weeksPlayed: number;
  bestWeekStreak: number;
  /** Weeks they were the first to reach their goal. */
  firstToGoal: number;
  /** Everything logged per challenge, biggest total first. */
  challenges: ChallengeTotal[];
  /** Days they hit a daily challenge's target. */
  challengeDays: number;
  /** 75 Hard / Soft: days with everything ticked. */
  hard: { days: number; name: string } | null;
};

export type Award = {
  key: "early" | "late" | "first" | "doubles" | "weekend" | "reps" | "gyms" | "sank";
  winners: Player[];
  value: number;
};

export type GroupYear = {
  members: PersonYear[]; // most days first
  /** 1-based place by days gone. Same days = same place. */
  place: Record<string, number>;
  checkIns: number;
  /** Days on which everyone who was in the club went. */
  everyoneDays: number;
  /** Longest run of days with at least one of them at the gym. */
  longestRun: Run | null;
  weekdays: number[];
  /** Finished weeks, oldest first: true = everyone hit their goal. */
  weeks: { weekStart: string; perfect: boolean }[];
  perfectWeeks: number;
  punishments: number;
  punishmentsDone: number;
  challenges: ChallengeTotal[];
  awards: Award[];
};

export type Wrapped = { year: number; me: PersonYear; group: GroupYear | null };

const DAY_MS = 86400000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

/** Longest stretch of consecutive dates (the latest one if there's a tie). `days` is sorted and unique. */
export function longestRun(days: string[]): Run | null {
  let best: Run | null = null;
  let start = 0;
  for (let i = 0; i < days.length; i++) {
    if (i > 0 && daysBetween(days[i - 1], days[i]) !== 1) start = i;
    const length = i - start + 1;
    if (!best || length >= best.length) best = { length, from: days[start], to: days[i] };
  }
  return best;
}

/** Turns an instant into minutes since midnight, club time. */
function minuteOfDay(tz: string): (iso: string) => number {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "numeric", minute: "numeric" });
  return (iso) => {
    const p = f.formatToParts(new Date(iso));
    const get = (t: string) => Number(p.find((x) => x.type === t)!.value);
    return get("hour") * 60 + get("minute");
  };
}

// A 1 AM session is a late night, not an early morning: the gym day starts at 4 AM.
const GYM_DAY = 4 * 60;
const sinceGymDay = (minute: number) => (minute - GYM_DAY + 1440) % 1440;

const uniqueSorted = (list: string[]) => [...new Set(list)].sort();
const countDays = (days: string[]) => days.reduce((w, d) => (w[dayIndex(d)]++, w), [0, 0, 0, 0, 0, 0, 0]);

/** The keys sharing the highest value. Empty if nothing is above zero. */
function leaders<T>(items: T[], value: (t: T) => number): T[] {
  const max = Math.max(0, ...items.map(value));
  return max > 0 ? items.filter((t) => value(t) === max) : [];
}

function challengeTotals(challenges: Challenge[], logs: ChallengeLog[]): ChallengeTotal[] {
  return challenges
    .map((challenge) => ({ challenge, total: logs.reduce((n, l) => (l.challengeId === challenge.id ? n + l.amount : n), 0) }))
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total);
}

/** Everything for one Wrapped, or null if this person has no days in that year. */
export function computeWrapped(data: AppData, history: WeekSummary[], playerId: string, year: number = WRAPPED.year): Wrapped | null {
  const tz = data.settings.timezone;
  const jan1 = `${year}-01-01`;
  const dec31 = `${year}-12-31`;
  const inYear = (day: string) => day >= jan1 && day <= dec31;

  // The people who were in the club that year, and the check-ins that count for each.
  const start = new Map<string, string>();
  for (const p of data.players) {
    const from = firstPossibleDay(p, year, tz);
    if (from) start.set(p.id, from);
  }
  if (!start.has(playerId)) return null;
  const dated = data.checkIns
    .map((c) => ({ c, day: localDate(c.checkedInAt, tz) }))
    .filter(({ c, day }) => day <= dec31 && day >= (start.get(c.userId) ?? "9999"))
    .sort((a, b) => Date.parse(a.c.checkedInAt) - Date.parse(b.c.checkedInAt));

  // Weeks that finished inside the year, so nothing changes while Wrapped is up.
  const weeks = history.filter((w) => inYear(w.weekEnd)).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  const firsts = firstToGoal(weeks, data.checkIns, tz).wins;
  const logs = data.challengeLogs.filter((l) => inYear(l.day));
  const minute = minuteOfDay(tz);
  const gymName = (c: CheckIn) => data.gyms.find((g) => g.id === c.gymId)?.name ?? c.gymName;
  const gymKey = (c: CheckIn) => c.gymId ?? c.gymName;

  function person(player: Player): PersonYear {
    const from = start.get(player.id)!;
    const mine = dated.filter(({ c }) => c.userId === player.id);
    const days = uniqueSorted(mine.map((m) => m.day));
    const possible = daysBetween(from, dec31) + 1;

    const perDay = new Map<string, number>();
    const perWeek = new Map<string, number>();
    const gyms = new Map<string, { name: string; count: number }>();
    for (const { c, day } of mine) {
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
      const wk = weekStartOf(day);
      perWeek.set(wk, (perWeek.get(wk) ?? 0) + 1);
      const g = gyms.get(gymKey(c)) ?? { name: gymName(c), count: 0 };
      g.count++;
      gyms.set(gymKey(c), g);
    }
    const weekdays = countDays(days);
    const months = Array.from({ length: 12 }, (_, month) => ({ month, days: days.filter((d) => Number(d.slice(5, 7)) === month + 1).length }));

    // Usual time: the middle check-in, so one odd late night doesn't drag it.
    const timed = mine
      .filter(({ c }) => !c.manual)
      .map(({ c }) => ({ at: c.checkedInAt, minute: minute(c.checkedInAt) }))
      .sort((a, b) => sinceGymDay(a.minute) - sinceGymDay(b.minute));

    // Same gym, same day.
    const visits = new Set(mine.map(({ c, day }) => `${day} ${gymKey(c)}`));
    const buddies = data.players
      .filter((p) => p.id !== player.id && start.has(p.id))
      .map((p) => ({
        player: p,
        days: new Set(dated.filter(({ c, day }) => c.userId === p.id && visits.has(`${day} ${gymKey(c)}`)).map((x) => x.day)).size,
      }))
      .sort((a, b) => b.days - a.days);

    let weeksHit = 0;
    let weeksPlayed = 0;
    let streak = 0;
    let bestWeekStreak = 0;
    for (const w of weeks) {
      const row = w.rows.find((r) => r.player.id === player.id);
      if (!row || row.exempt) continue;
      weeksPlayed++;
      streak = row.completed ? streak + 1 : 0;
      if (row.completed) weeksHit++;
      bestWeekStreak = Math.max(bestWeekStreak, streak);
    }

    const myLogs = logs.filter((l) => l.userId === player.id);
    const doneDays = new Set<string>();
    for (const day of new Set(myLogs.map((l) => l.day))) {
      const today = myLogs.filter((l) => l.day === day);
      // Each day is judged against the target that applied when it was logged.
      if (lifetimeStats(data.challenges, today, player.id, addDays(dec31, 1), tz).some((s) => s.daysCompleted > 0)) doneDays.add(day);
    }

    const runs = data.programs
      .filter((p) => p.userId === player.id)
      .map((p) => ({
        name: p.name,
        days: computeRun(p, data.programDays, addDays(dec31, 1)).calendar.filter((c) => c.state === "done" && inYear(c.day)).map((c) => c.day),
      }))
      .sort((a, b) => b.days.length - a.days.length);
    const hardDays = new Set(runs.flatMap((r) => r.days)).size;

    return {
      player,
      from,
      to: dec31,
      possible,
      days,
      pct: Math.round((days.length / possible) * 100),
      checkIns: mine.length,
      doubleDays: [...perDay.values()].filter((n) => n > 1).length,
      weekdays,
      topWeekdays: leaders([0, 1, 2, 3, 4, 5, 6], (i) => weekdays[i]),
      clock: timed.length
        ? { usual: timed[Math.floor((timed.length - 1) / 2)].minute, earliest: timed[0].at, latest: timed[timed.length - 1].at, count: timed.length }
        : null,
      gyms: [...gyms.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      buddy: buddies[0]?.days ? buddies[0] : null,
      longestRun: longestRun(days),
      biggestWeek: [...perWeek].map(([weekStart, count]) => ({ weekStart, count })).sort((a, b) => b.count - a.count || b.weekStart.localeCompare(a.weekStart))[0] ?? null,
      biggestMonth: leaders(months, (m) => m.days).at(-1) ?? null,
      weeksHit,
      weeksPlayed,
      bestWeekStreak,
      firstToGoal: firsts[player.id] ?? 0,
      challenges: challengeTotals(data.challenges, myLogs),
      challengeDays: doneDays.size,
      hard: hardDays > 0 ? { days: hardDays, name: runs[0].name } : null,
    };
  }

  const members = data.players
    .filter((p) => start.has(p.id))
    .map(person)
    .sort((a, b) => b.days.length - a.days.length || b.checkIns - a.checkIns || a.player.name.localeCompare(b.player.name));
  const me = members.find((m) => m.player.id === playerId)!;
  if (members.length < 2) return { year, me, group: null };

  const byDay = new Map<string, Set<string>>();
  for (const { c, day } of dated) byDay.set(day, (byDay.get(day) ?? new Set()).add(c.userId));
  let everyoneDays = 0;
  for (const [day, who] of byDay) {
    // Everyone who had joined by then. Paused players don't hold it up.
    const expected = members.filter((m) => m.from <= day && !m.player.paused);
    if (expected.length > 1 && expected.every((m) => who.has(m.player.id))) everyoneDays++;
  }
  const groupWeeks = weeks
    .filter((w) => w.rows.some((r) => !r.exempt))
    .map((w) => ({ weekStart: w.weekStart, perfect: w.culprits.length === 0 }));

  const group: GroupYear = {
    members,
    place: Object.fromEntries(members.map((m) => [m.player.id, 1 + members.filter((o) => o.days.length > m.days.length).length])),
    checkIns: dated.length,
    everyoneDays,
    longestRun: longestRun([...byDay.keys()].sort()),
    weekdays: countDays(dated.map((d) => d.day)),
    weeks: groupWeeks,
    perfectWeeks: groupWeeks.filter((w) => w.perfect).length,
    punishments: weeks.filter((w) => w.debt).length,
    punishmentsDone: weeks.filter((w) => w.debt?.status === "done").length,
    challenges: challengeTotals(data.challenges, logs.filter((l) => start.has(l.userId))),
    awards: awards(members),
  };
  return { year, me, group };
}

/** Who gets what. No award when nobody earned it, or when it's a tie between everyone or more than two. */
function awards(members: PersonYear[]): Award[] {
  const out: Award[] = [];
  const give = (key: Award["key"], from: PersonYear[], score: (m: PersonYear) => number, value = score) => {
    const won = leaders(from, score);
    if (won.length && won.length <= 2 && won.length < members.length) out.push({ key, winners: won.map((m) => m.player), value: value(won[0]) });
  };
  // A usual time needs a few check-ins behind it, and someone to compare with.
  const regulars = members.filter((m) => m.clock && m.clock.count >= 5);
  if (regulars.length > 1) {
    give("early", regulars, (m) => 1440 - sinceGymDay(m.clock!.usual), (m) => m.clock!.usual);
    give("late", regulars, (m) => 1 + sinceGymDay(m.clock!.usual), (m) => m.clock!.usual);
  }
  give("first", members, (m) => m.firstToGoal);
  give("doubles", members, (m) => m.doubleDays);
  give("weekend", members, (m) => m.weekdays[5] + m.weekdays[6]);
  give("reps", members, (m) => m.challengeDays);
  give("gyms", members, (m) => (m.gyms.length > 1 ? m.gyms.length : 0));
  give("sank", members, (m) => m.weeksPlayed - m.weeksHit);
  return out;
}

/** 402 → "6:42 AM" */
export function clockLabel(minute: number): string {
  const h = Math.floor(minute / 60);
  return `${h % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
