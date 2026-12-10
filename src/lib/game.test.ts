import { test } from "node:test";
import assert from "node:assert/strict";
import { computeGame, statusFor } from "./game.ts";
import { addDays, localDate, midnightIn, weekKey, weekStartOf, isoWeekNumber, weekRangeLabel } from "./week.ts";
import type { AppData, CheckIn, Player } from "./types.ts";

const tz = "America/New_York";

test("week math", () => {
  assert.equal(weekStartOf("2026-10-06"), "2026-10-05"); // Tue → Mon
  assert.equal(weekStartOf("2026-10-11"), "2026-10-05"); // Sun → Mon
  assert.equal(weekStartOf("2026-10-12"), "2026-10-12");
  // 02:00 UTC Monday is still Sunday evening in New York
  assert.equal(weekKey("2026-10-12T02:00:00Z", tz), "2026-10-05");
  assert.equal(midnightIn("2026-10-12", tz).toISOString(), "2026-10-12T04:00:00.000Z");
  // DST end (Nov 1 2026): midnight is EST afterwards
  assert.equal(midnightIn("2026-11-02", tz).toISOString(), "2026-11-02T05:00:00.000Z");
  assert.equal(isoWeekNumber("2026-10-05"), 41);
  assert.equal(weekRangeLabel("2026-09-28"), "Sep 28 – Oct 4");
  assert.equal(weekRangeLabel("2026-10-05"), "Oct 5 – 11");
});

test("status thresholds", () => {
  assert.deepEqual([0, 1, 2, 3, 5].map(statusFor), ["safe", "one", "close", "problem", "problem"]);
});

const players: Player[] = ["A", "B", "C"].map((n, i) => ({
  id: n, name: n, avatar: "💪", color: "#fff", isAdmin: i === 0, isOwner: i === 0, createdAt: "2026-09-14T12:00:00Z", weeklyRequirement: null, paused: false,
}));

function ci(userId: string, date: string, hour = 12): CheckIn {
  const t = new Date(midnightIn(date, tz).getTime() + hour * 3600000).toISOString();
  return { id: userId + t, userId, latitude: 0, longitude: 0, accuracy: 5, distanceM: 1, radiusM: 150, gymId: "g", gymName: "G", manual: false, addedBy: null, note: null, checkedInAt: t };
}

function data(checkIns: CheckIn[]): AppData {
  return {
    players, checkIns, results: [], punishments: [], gyms: [], challenges: [], challengeLogs: [], challengePicks: [], programs: [], programDays: [], messages: [], reactions: [],
    settings: {
      appTitle: "", appSubtitle: "", checkInRadius: 150,
      weeklyRequirement: 5, cooldownHours: 4, punishment: "Lunch", timezone: tz, challengeRotation: false,
    },
  };
}

test("standings, danger, history, streaks", () => {
  const ins: CheckIn[] = [];
  // Week of Sep 14 & 21 & 28: A completes all, B completes 2 then fails, C fails first
  for (const wk of ["2026-09-14", "2026-09-21", "2026-09-28"]) {
    for (let d = 0; d < 5; d++) ins.push(ci("A", addDays(wk, d)));
  }
  for (const wk of ["2026-09-14", "2026-09-21"]) for (let d = 0; d < 6; d++) ins.push(ci("B", addDays(wk, d)));
  for (let d = 0; d < 3; d++) ins.push(ci("B", addDays("2026-09-28", d)));
  for (let d = 0; d < 2; d++) ins.push(ci("C", addDays("2026-09-14", d)));
  for (const wk of ["2026-09-21", "2026-09-28"]) for (let d = 0; d < 5; d++) ins.push(ci("C", addDays(wk, d)));
  // Current week (Oct 5): A 2, B 4, C 0
  ins.push(ci("A", "2026-10-05", 7), ci("A", "2026-10-06", 7));
  for (let h = 0; h < 4; h++) ins.push(ci("B", "2026-10-05", 6 + h * 4));

  const now = new Date(midnightIn("2026-10-06", tz).getTime() + 15 * 3600000);
  const g = computeGame(data(ins), now);
  assert.equal(g.weekStart, "2026-10-05");
  assert.equal(g.daysLeft, 6);
  assert.deepEqual(g.standings.map((s) => [s.player.id, s.count, s.status]), [
    ["B", 4, "one"], ["A", 2, "problem"], ["C", 0, "problem"],
  ]);
  // Tuesday with 6 days left: C is last on 0/5, but has slack. Behind isn't danger.
  assert.equal(g.standings.some((s) => s.inDanger), false);
  assert.equal(g.standings.find((s) => s.player.id === "A")!.checkedInToday, true);

  assert.equal(g.history.length, 3);
  assert.equal(g.history[0].weekStart, "2026-09-28");
  assert.deepEqual(g.history[0].culprits.map((l) => l.player.id), ["B"]);
  assert.equal(g.lastFinishedWeek?.weekStart, "2026-09-28");
  assert.equal(g.stats.A.currentStreak, 3);
  assert.equal(g.stats.B.currentStreak, 0);
  assert.equal(g.stats.B.bestStreak, 2);
  assert.equal(g.stats.C.currentStreak, 2);
  assert.equal(g.stats.C.soloFails, 1); // only one who missed Sep 14
  assert.equal(g.stats.B.soloFails, 1); // only one who missed Sep 28
  assert.equal(g.stats.A.total, 17);
});

test("frozen results win over live recompute", () => {
  const d = data([ci("A", "2026-09-28")]);
  d.results = players.map((p) => ({
    weekStart: "2026-09-28", userId: p.id, count: p.id === "A" ? 1 : 5, requirement: 5,
    completed: p.id !== "A", punishment: p.id === "A" ? "Old punishment" : null, exempt: false,
  }));
  const g = computeGame(d, new Date("2026-10-06T15:00:00Z"));
  const w = g.history.find((h) => h.weekStart === "2026-09-28")!;
  assert.equal(w.frozen, true);
  assert.equal(w.punishment, "Old punishment");
  assert.deepEqual(w.culprits.map((l) => l.player.id), ["A"]);
});

test("completing the requirement ranks first and extends streak live", () => {
  const ins: CheckIn[] = [];
  for (let h = 0; h < 5; h++) ins.push(ci("C", "2026-10-05", 1 + h * 4));
  for (let h = 0; h < 6; h++) ins.push(ci("A", "2026-10-06", 0 + h * 2));
  const g = computeGame(data(ins), new Date("2026-10-07T03:00:00Z"));
  assert.deepEqual(g.standings.map((s) => s.player.id), ["C", "A", "B"]); // C reached 5 first
  assert.equal(g.stats.C.streakIncludesThisWeek, true);
  assert.equal(g.standings.some((s) => s.inDanger), false); // B is on 0, but it's only Tuesday
});

test("nobody is singled out in a full tie", () => {
  const g = computeGame(data([ci("A", "2026-10-05"), ci("B", "2026-10-05"), ci("C", "2026-10-05")]), new Date("2026-10-06T15:00:00Z"));
  assert.equal(g.standings.some((s) => s.inDanger), false);
  assert.equal(localDate(g.weekEndsAt, tz), "2026-10-12");
});

test("joining mid-week is a warm-up", () => {
  const d = data([ci("A", "2026-10-05")]);
  d.players = [...players, { id: "D", name: "D", avatar: "x", color: "#fff", isAdmin: false, isOwner: false, createdAt: "2026-09-24T12:00:00Z", weeklyRequirement: null, paused: false }];
  const g = computeGame(d, new Date("2026-10-06T15:00:00Z"));
  const w21 = g.history.find((h) => h.weekStart === "2026-09-21")!;
  assert.equal(w21.rows.some((r) => r.player.id === "D"), false); // joined Thursday
  const w28 = g.history.find((h) => h.weekStart === "2026-09-28")!;
  assert.equal(w28.rows.some((r) => r.player.id === "D"), true);
  const fresh = computeGame({ ...d, players: [...d.players, { ...d.players[3], id: "E", createdAt: "2026-10-06T12:00:00Z" }] }, new Date("2026-10-06T15:00:00Z"));
  assert.equal(fresh.standings.find((s) => s.player.id === "E")!.warmup, true);
  assert.equal(fresh.standings.find((s) => s.player.id === "E")!.inDanger, false);
});

test("group punishment tracker", () => {
  const ins: CheckIn[] = [];
  // Sep 21: everyone safe. Sep 28: only C misses → group owes it.
  for (const wk of ["2026-09-21", "2026-09-28"]) for (const u of ["A", "B", "C"]) {
    const n = wk === "2026-09-28" && u === "C" ? 2 : 5;
    for (let d = 0; d < n; d++) ins.push(ci(u, addDays(wk, d)));
  }
  const d = data(ins);
  let g = computeGame(d, new Date("2026-10-06T15:00:00Z"));
  assert.deepEqual(g.owed.map((w) => w.weekStart), ["2026-09-14", "2026-09-28"]); // Sep 14: nobody checked in
  assert.equal(g.history.find((w) => w.weekStart === "2026-09-21")!.debt, null);
  assert.deepEqual(g.owed[1].culprits.map((c) => c.player.id), ["C"]);

  d.punishments = [{ weekStart: "2026-09-28", text: "Group sauna", status: "done", completedAt: "2026-10-04T12:00:00Z", completedBy: "A", doneBy: [] }];
  g = computeGame(d, new Date("2026-10-06T15:00:00Z"));
  assert.deepEqual(g.paid.map((w) => w.weekStart), ["2026-09-28"]);
  assert.equal(g.paid[0].punishment, "Group sauna");
  assert.deepEqual(g.owed.map((w) => w.weekStart), ["2026-09-14"]);
});

test("per-player weekly goals", () => {
  const ins: CheckIn[] = [];
  // Last week: A 5, B 4, C 3 — C's goal is 3, so only B missed.
  for (const [u, n] of [["A", 5], ["B", 4], ["C", 3]] as const) for (let d = 0; d < n; d++) ins.push(ci(u, addDays("2026-09-28", d)));
  // This week: C has 3 → already safe; A has 3 → 2 to go.
  for (let d = 0; d < 3; d++) ins.push(ci("C", addDays("2026-10-05", 0), 6 + d * 5), ci("A", addDays("2026-10-05", 0), 6 + d * 5));
  const d = data(ins);
  d.players = players.map((p) => (p.id === "C" ? { ...p, weeklyRequirement: 3 } : p));
  const g = computeGame(d, new Date("2026-10-06T15:00:00Z"));
  const c = g.standings.find((s) => s.player.id === "C")!;
  assert.equal(c.required, 3);
  assert.equal(c.completed, true);
  assert.equal(c.status, "safe");
  assert.equal(g.standings.find((s) => s.player.id === "A")!.remaining, 2);
  assert.equal(g.standings[0].player.id, "C"); // done ranks first
  const last = g.history.find((w) => w.weekStart === "2026-09-28")!;
  assert.deepEqual(last.culprits.map((r) => r.player.id), ["B"]);
  assert.equal(last.rows.find((r) => r.player.id === "C")!.requirement, 3);
});

test("paused players don't count: no danger, no culprit, streak frozen", () => {
  const ins: CheckIn[] = [];
  // Sep 28 (not closed yet, C paused): A and B do 5, C does 0. This week: C paused with 0.
  for (const u of ["A", "B"]) for (let d = 0; d < 5; d++) ins.push(ci(u, addDays("2026-09-28", d)));
  ins.push(ci("A", "2026-10-05"), ci("B", "2026-10-05"));
  const d = data(ins);
  d.players = players.map((p) => (p.id === "C" ? { ...p, paused: true } : p));
  // Sep 14 and Sep 21 were closed earlier with everyone at 5 (C not paused then).
  d.results = ["2026-09-14", "2026-09-21"].flatMap((wk) =>
    ["A", "B", "C"].map((id) => ({ weekStart: wk, userId: id, count: 5, requirement: 5, completed: true, punishment: null, exempt: false })),
  );
  const g = computeGame(d, new Date("2026-10-06T15:00:00Z"));
  const c = g.standings.find((s) => s.player.id === "C")!;
  assert.equal(c.paused, true);
  assert.equal(c.inDanger, false);
  assert.equal(g.standings.at(-1)!.player.id, "C"); // paused sits at the bottom
  const sep28 = g.history.find((w) => w.weekStart === "2026-09-28")!;
  assert.equal(sep28.culprits.length, 0); // C's 0 doesn't sink the group
  assert.equal(sep28.debt, null);
  assert.equal(g.stats.C.currentStreak, 2); // 2-week streak survives the paused week
  assert.equal(g.stats.C.weeksFailed, 0);
  // A frozen exempt row behaves the same once C is unpaused.
  d.results.push(...["A", "B", "C"].map((id) => ({ weekStart: "2026-09-28", userId: id, count: id === "C" ? 0 : 5, requirement: 5, completed: id !== "C", punishment: null, exempt: id === "C" })));
  const g2 = computeGame({ ...d, players }, new Date("2026-10-06T15:00:00Z"));
  assert.equal(g2.history.find((w) => w.weekStart === "2026-09-28")!.culprits.length, 0);
  assert.equal(g2.stats.C.currentStreak, 2);
});

test("danger means no slack left, not just being behind", () => {
  // Saturday Oct 10 (2 days left: Sat + Sun).
  const ins: CheckIn[] = [];
  for (let d = 0; d < 5; d++) ins.push(ci("A", addDays("2026-10-05", d))); // A done
  for (let d = 0; d < 3; d++) ins.push(ci("B", addDays("2026-10-05", d))); // B 3/5: needs Sat + Sun
  for (let d = 0; d < 4; d++) ins.push(ci("C", addDays("2026-10-05", d))); // C 4/5: one spare day
  const sat = new Date(midnightIn("2026-10-10", tz).getTime() + 10 * 3600000);
  let g = computeGame(data(ins), sat);
  assert.equal(g.daysLeft, 2);
  const by = (id: string) => g.standings.find((s) => s.player.id === id)!;
  assert.deepEqual([by("A").inDanger, by("B").inDanger, by("C").inDanger], [false, true, false]);
  assert.equal(by("B").needsDoubles, false);

  // C checks in Saturday morning → still needs 1 with only Sunday left: no spare, so danger.
  // B checks in Saturday too → needs 1, only Sunday: danger. Neither needs doubles.
  g = computeGame(data([...ins, ci("C", "2026-10-10", 8)]), sat);
  assert.equal(by("C").inDanger, false); // 5/5 now
  const ins2 = [...ins.filter((c) => c.userId !== "C"), ci("C", "2026-10-05"), ci("C", "2026-10-06"), ci("C", "2026-10-10", 8)];
  g = computeGame(data(ins2), sat);
  assert.equal(by("C").count, 3); // needs 2, been today, only Sunday left → doubles + danger
  assert.deepEqual([by("C").inDanger, by("C").needsDoubles], [true, true]);

  // Monday morning: nobody has checked in, nobody is in danger.
  g = computeGame(data([]), new Date(midnightIn("2026-10-12", tz).getTime() + 9 * 3600000));
  assert.equal(g.standings.some((s) => s.inDanger), false);
});

test("a week's punishment is owed by everyone who played it, not paused players", () => {
  // A misses, B makes it, C is paused: the group owes it, and A and B tick it off.
  const ins: CheckIn[] = [];
  for (let d = 0; d < 5; d++) ins.push(ci("B", addDays("2026-09-14", d)));
  const d = data(ins);
  d.players = d.players.map((p) => (p.id === "C" ? { ...p, paused: true } : p));
  const g = computeGame(d, new Date("2026-09-23T15:00:00Z"));
  const wk = g.history.find((w) => w.weekStart === "2026-09-14")!;
  assert.ok(wk.debt);
  assert.deepEqual(wk.owers.map((p) => p.id).sort(), ["A", "B"]);
  assert.deepEqual(wk.debt!.doneBy, []);
});
