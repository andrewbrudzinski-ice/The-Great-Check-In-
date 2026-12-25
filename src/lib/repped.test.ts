import { test } from "node:test";
import assert from "node:assert/strict";
import { computeGame } from "./game.ts";
import type { AppData, Challenge, ChallengeLog, CheckIn, Player, Program, ProgramDay } from "./types.ts";
import { addDays, midnightIn } from "./week.ts";
import { clockLabel, computeRepped, firstPossibleDay, longestRun, REPPED, reppedIsOn } from "./repped.ts";

const tz = "America/New_York";
const player = (id: string, createdAt: string, over: Partial<Player> = {}): Player => ({
  id, name: id, avatar: "💪", color: "#fff", isAdmin: false, isOwner: false, createdAt, weeklyRequirement: null, paused: false, ...over,
});
const at = (date: string, hour: number, minute = 0) => new Date(midnightIn(date, tz).getTime() + (hour * 60 + minute) * 60000).toISOString();
let n = 0;
const ci = (userId: string, date: string, hour = 12, over: Partial<CheckIn> = {}): CheckIn => ({
  id: `c${n++}`, userId, latitude: 0, longitude: 0, accuracy: 5, distanceM: 1, radiusM: 150, gymId: "g1", gymName: "Iron", manual: false, addedBy: null, note: null,
  checkedInAt: at(date, hour), ...over,
});
const base = (players: Player[], checkIns: CheckIn[], over: Partial<AppData> = {}): AppData => ({
  players, checkIns, results: [], punishments: [], gyms: [], challenges: [], challengeLogs: [], challengePicks: [], programs: [], programDays: [], messages: [], reactions: [],
  settings: { appTitle: "", appSubtitle: "", checkInRadius: 150, weeklyRequirement: 2, cooldownHours: 4, punishment: "Lunch", timezone: tz, challengeRotation: true },
  ...over,
});
const NOW = new Date("2027-01-03T15:00:00Z");
const wrap = (d: AppData, id: string, now = NOW) => computeRepped(d, computeGame(d, now).history, id);

test("on Home January 1 to 7, 2027, and no other day", () => {
  assert.equal(reppedIsOn("2026-12-31"), false);
  assert.equal(reppedIsOn("2027-01-01"), true);
  assert.equal(reppedIsOn("2027-01-07"), true);
  assert.equal(reppedIsOn("2027-01-08"), false);
  assert.equal(reppedIsOn("2028-01-03"), false);
  assert.equal(REPPED.year, 2026);
});

test("possible days run from the day the account was made through December 31", () => {
  // 11 PM on Dec 21 in New York is already Dec 22 in UTC: the club's date counts.
  const p = player("A", at("2026-12-21", 23));
  assert.equal(firstPossibleDay(p, 2026, tz), "2026-12-21");
  const w = wrap(base([p], [ci("A", "2026-12-21", 23.5), ci("A", "2026-12-31", 23)]), "A")!;
  assert.equal(w.me.possible, 11);
  assert.deepEqual(w.me.days, ["2026-12-21", "2026-12-31"]);
  assert.equal(w.me.pct, 18);
});

test("someone here since before the year gets all 365 days; someone who joined after it gets no Repped", () => {
  const old = player("Old", at("2025-06-01", 9));
  const late = player("Late", at("2027-01-02", 9));
  const d = base([old, late], [ci("Old", "2025-12-31"), ci("Old", "2026-03-01"), ci("Late", "2027-01-02")]);
  const w = wrap(d, "Old")!;
  assert.equal(w.me.possible, 365);
  assert.equal(w.me.checkIns, 1);
  assert.equal(wrap(d, "Late"), null);
  // …and nobody to compare with, so no group part.
  assert.equal(w.group, null);
});

test("days count once each: a double day is one day and two check-ins; January doesn't leak in", () => {
  const p = player("A", at("2026-12-01", 8));
  const d = base([p], [ci("A", "2026-12-07", 7), ci("A", "2026-12-07", 18), ci("A", "2026-12-08", 7), ci("A", "2027-01-01", 9), ci("A", "2026-11-30", 9)]);
  const { me } = wrap(d, "A")!;
  assert.equal(me.days.length, 2);
  assert.equal(me.checkIns, 3);
  assert.equal(me.doubleDays, 1);
  assert.deepEqual(me.longestRun, { length: 2, from: "2026-12-07", to: "2026-12-08" });
  assert.deepEqual(me.biggestWeek, { weekStart: "2026-12-07", count: 3 });
  assert.deepEqual(me.biggestMonth, { month: 11, days: 2 });
});

test("longest run: the latest one wins a tie, and it crosses month ends", () => {
  assert.equal(longestRun([]), null);
  assert.deepEqual(longestRun(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-05"]), { length: 3, from: "2026-10-30", to: "2026-11-01" });
  assert.deepEqual(longestRun(["2026-10-01", "2026-10-02", "2026-10-10", "2026-10-11"]), { length: 2, from: "2026-10-10", to: "2026-10-11" });
});

test("usual time is the middle check-in; 1 AM is a late night; hand-added ones are left out", () => {
  const p = player("A", at("2026-12-01", 8));
  const d = base([p], [ci("A", "2026-12-02", 6), ci("A", "2026-12-03", 7), ci("A", "2026-12-04", 8), ci("A", "2026-12-06", 1), ci("A", "2026-12-07", 4, { manual: true })]);
  const { me } = wrap(d, "A")!;
  assert.equal(clockLabel(me.clock!.usual), "7:00 AM");
  assert.equal(me.clock!.earliest, at("2026-12-02", 6));
  assert.equal(me.clock!.latest, at("2026-12-06", 1));
  assert.equal(me.days.length, 5);
  assert.equal(clockLabel(0), "12:00 AM");
  assert.equal(clockLabel(12 * 60 + 5), "12:05 PM");
});

test("weeks: only ones that finished in the year, so Monday January 4 changes nothing", () => {
  const p = [player("A", at("2026-12-01", 8)), player("B", at("2026-12-01", 8))];
  const d = base(p, [
    ci("A", "2026-12-07"), ci("A", "2026-12-08"), ci("B", "2026-12-07"), ci("B", "2026-12-09"), // both hit 2
    ci("A", "2026-12-14"), ci("A", "2026-12-15"), ci("B", "2026-12-14"), // B misses
    ci("A", "2026-12-21"), ci("A", "2026-12-22"), ci("B", "2026-12-21"), ci("B", "2026-12-22", 10), // B gets there first
    ci("A", "2026-12-28"), // the week that runs into January
  ]);
  for (const now of [new Date("2027-01-01T15:00:00Z"), new Date("2027-01-04T15:00:00Z"), new Date("2027-01-07T15:00:00Z")]) {
    const w = wrap(d, "A", now)!;
    assert.deepEqual([w.me.weeksHit, w.me.weeksPlayed, w.me.bestWeekStreak], [3, 3, 3]);
    assert.deepEqual(w.group!.weeks.map((x) => x.perfect), [true, false, true]);
    assert.deepEqual([w.group!.perfectWeeks, w.group!.punishments, w.group!.punishmentsDone], [2, 1, 0]);
    const sank = w.group!.awards.find((a) => a.key === "sank")!;
    assert.deepEqual([sank.winners.map((x) => x.name), sank.value], [["B"], 1]);
    const first = w.group!.awards.find((a) => a.key === "first")!;
    assert.deepEqual([first.winners.map((x) => x.name), first.value], [["A"], 2]);
  }
});

test("group: totals, places (ties share one), days everyone went, buddy at the same gym", () => {
  const p = [player("A", at("2026-12-01", 8)), player("B", at("2026-12-01", 8)), player("C", at("2026-12-10", 8)), player("New", at("2027-01-02", 8))];
  const other = { gymId: "g2", gymName: "Other" };
  const d = base(p, [
    ci("A", "2026-12-02"), ci("B", "2026-12-02"), // everyone (C hadn't joined)
    ci("A", "2026-12-11"), ci("B", "2026-12-11", 9, other), ci("C", "2026-12-11"), // everyone, B at another gym
    ci("A", "2026-12-12"), ci("C", "2026-12-12"), // no B
    ci("A", "2026-12-14"), ci("B", "2026-12-15"),
    ci("New", "2027-01-02"),
  ]);
  const w = wrap(d, "A")!;
  const g = w.group!;
  assert.deepEqual(g.members.map((m) => m.player.name), ["A", "B", "C"]);
  assert.deepEqual(g.place, { A: 1, B: 2, C: 3 });
  assert.equal(g.checkIns, 9);
  assert.equal(g.everyoneDays, 2);
  assert.deepEqual([w.me.buddy!.player.name, w.me.buddy!.days], ["C", 2]);
  assert.deepEqual(wrap(d, "B")!.me.gyms, [{ name: "Iron", count: 2 }, { name: "Other", count: 1 }]);
  assert.deepEqual(g.longestRun, { length: 2, from: "2026-12-14", to: "2026-12-15" });
  const tie = wrap(base(p.slice(0, 2), [ci("A", "2026-12-02"), ci("B", "2026-12-03")]), "A")!.group!;
  assert.deepEqual(tie.place, { A: 1, B: 1 });
  // Nobody stands out: no awards at all.
  assert.deepEqual(tie.awards, []);
});

test("a paused player doesn't spoil 'everyone went', perfect weeks, or their own record", () => {
  const p = [player("A", at("2026-12-01", 8)), player("B", at("2026-12-01", 8)), player("P", at("2026-12-01", 8), { paused: true })];
  const w = wrap(base(p, [ci("A", "2026-12-07"), ci("A", "2026-12-08"), ci("B", "2026-12-07"), ci("B", "2026-12-08")]), "P", new Date("2027-01-01T15:00:00Z"))!;
  assert.equal(w.group!.everyoneDays, 2);
  assert.equal(w.group!.weeks[0].perfect, true);
  assert.deepEqual([w.me.weeksHit, w.me.weeksPlayed, w.me.days.length, w.me.pct], [0, 0, 0, 0]);
});

test("no check-ins at all: zeros and nulls, not a crash", () => {
  const { me } = wrap(base([player("A", at("2026-12-20", 8)), player("B", at("2026-12-20", 8))], []), "A")!;
  assert.deepEqual([me.days.length, me.possible, me.pct, me.checkIns], [0, 12, 0, 0]);
  assert.deepEqual([me.clock, me.buddy, me.longestRun, me.biggestWeek, me.biggestMonth, me.hard], [null, null, null, null, null, null]);
  assert.deepEqual([me.topWeekdays, me.gyms, me.challenges], [[], [], []]);
});

test("challenge totals and days done, and 75 Hard days, only from that year", () => {
  const ch = (id: string, dailyTarget: number): Challenge => ({ id, name: id, emoji: "💪", dailyTarget, unit: "reps", archived: false, createdBy: null, createdAt: at("2026-12-01", 0), sortOrder: 0 });
  const log = (challengeId: string, day: string, amount: number, target: number): ChallengeLog => ({ id: `l${n++}`, challengeId, userId: "A", amount, target, day, loggedAt: at(day, 9) });
  const program: Program = { id: "r", userId: "A", name: "30 Hard", strict: true, lengthDays: 30, tasks: [{ id: "t", label: "t", emoji: "" }], startDate: "2026-12-30", status: "active", attempt: 1, createdAt: at("2026-12-30", 8), endedAt: null };
  const programDays: ProgramDay[] = ["2026-12-30", "2026-12-31", "2027-01-01"].map((day) => ({ programId: "r", day, done: ["t"] }));
  const d = base([player("A", at("2026-12-01", 8))], [], {
    challenges: [ch("pushups", 100), ch("burpees", 50)],
    // The first day's target was 50 when it was logged, though it's 100 now.
    challengeLogs: [log("pushups", "2026-12-02", 50, 50), log("pushups", "2026-12-03", 40, 100), log("pushups", "2026-12-03", 60, 100), log("burpees", "2026-12-04", 20, 50), log("burpees", "2027-01-01", 50, 50)],
    programs: [program], programDays,
  });
  const { me } = wrap(d, "A")!;
  assert.deepEqual(me.challenges.map((c) => [c.challenge.id, c.total]), [["pushups", 150], ["burpees", 20]]);
  assert.equal(me.challengeDays, 2);
  assert.deepEqual(me.hard, { days: 2, name: "30 Hard" });
});

test("early bird and night owl need five real check-ins each", () => {
  const p = [player("A", at("2026-12-01", 8)), player("B", at("2026-12-01", 8)), player("C", at("2026-12-01", 8))];
  const five = (id: string, hour: number) => Array.from({ length: 5 }, (_, i) => ci(id, addDays("2026-12-02", i), hour));
  const g = wrap(base(p, [...five("A", 6), ...five("B", 20), ci("C", "2026-12-02", 5)]), "A")!.group!;
  const get = (k: string) => { const a = g.awards.find((x) => x.key === k)!; return [a.winners.map((w) => w.name).join(), clockLabel(a.value)]; };
  assert.deepEqual(get("early"), ["A", "6:00 AM"]);
  assert.deepEqual(get("late"), ["B", "8:00 PM"]);
});

test("a manual check-in at another gym, with no location, counts like any other", () => {
  const p = player("A", at("2026-12-01", 9));
  const away = { gymId: null, gymName: "Beach Gym", latitude: null, longitude: null, accuracy: null, distanceM: null, radiusM: null, manual: true, addedBy: "A" };
  const w = wrap(base([p], [ci("A", "2026-12-02"), ci("A", "2026-12-24", 12, away), ci("A", "2026-12-25", 12, away)]), "A")!;
  assert.equal(w.me.checkIns, 3);
  assert.deepEqual(w.me.days, ["2026-12-02", "2026-12-24", "2026-12-25"]);
  assert.match(JSON.stringify(w.me), /Beach Gym/);
});
