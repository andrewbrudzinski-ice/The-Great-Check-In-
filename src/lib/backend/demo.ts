// Local demo backend: used automatically when no Supabase credentials are
// configured. Data lives in localStorage and is seeded with a few weeks of
// fake history so every screen has something to show. Not secure — it's a
// preview, and it says so in the UI.
import { DEFAULT_SETTINGS, PLAYER_COLORS } from "../config";
import { distanceM } from "../geo";
import { matchGym } from "../gyms";
import { pickFor, randomPick } from "../challenges";
import { PRESETS } from "../programs";
import type { AppData, Challenge, ChallengeLog, ChallengePick, ChatMessage, MessageReaction, Program, ProgramDay, CheckIn, CheckInResult, Gym, Player, Punishment, Settings, WeekResult } from "../types";
import { addDays, localDate, midnightIn, weekKey, weekStartOf } from "../week";
import type { Backend, GymInput, Session } from "./types";

const KEY = "tgci-demo-v15";
const SESSION_KEY = "tgci-demo-session";

type DemoDB = AppData;

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function uid(r: () => number) {
  return Array.from({ length: 4 }, () => Math.floor(r() * 0xffffffff).toString(16).padStart(8, "0")).join("-");
}

function browserTz() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_SETTINGS.timezone;
  } catch {
    return DEFAULT_SETTINGS.timezone;
  }
}

/** Today's random challenge, picked on first use (like todays_challenge()). */
function todaysPick(db: DemoDB): Challenge | null {
  if (!db.settings.challengeRotation) return null;
  const today = localDate(new Date(), db.settings.timezone);
  const cur = pickFor(db.challengePicks, db.challenges, today);
  if (cur && !cur.archived) return cur;
  const next = randomPick(db.challenges, pickFor(db.challengePicks, db.challenges, addDays(today, -1))?.id);
  db.challengePicks = db.challengePicks.filter((x) => x.day !== today);
  if (next) db.challengePicks.push({ day: today, challengeId: next.id });
  write(db);
  return next;
}

function seed(): DemoDB {
  const r = rng(42);
  const tz = browserTz();
  const settings: Settings = { ...DEFAULT_SETTINGS, timezone: tz };
  const now = new Date();
  const thisWeek = weekKey(now, tz);
  const weeks = 9;
  const firstWeek = addDays(thisWeek, -7 * weeks);
  const created = midnightIn(firstWeek, tz).toISOString();

  const players: Player[] = [
    { id: "p-andrew", name: "Andrew", avatar: "🦍", color: PLAYER_COLORS[0], isAdmin: true, isOwner: true, createdAt: created, weeklyRequirement: null, paused: false },
    { id: "p-mike", name: "Mike", avatar: "🦈", color: PLAYER_COLORS[1], isAdmin: false, isOwner: false, createdAt: created, weeklyRequirement: null, paused: false },
    { id: "p-john", name: "John", avatar: "🐻", color: PLAYER_COLORS[2], isAdmin: false, isOwner: false, createdAt: created, weeklyRequirement: null, paused: false },
  ];
  const gym = (id: string, name: string, latitude: number, longitude: number, radiusM: number, createdBy: string, status: Gym["status"] = "approved"): Gym => ({
    id, name, latitude, longitude, radiusM, status, createdBy,
    approvedBy: status === "approved" ? "p-andrew" : null, archived: false, createdAt: created,
  });
  const gyms: Gym[] = [
    gym("g-iron", "Demo Iron Club", 40.7359, -73.9911, 150, "p-andrew"),
    gym("g-midtown", "Midtown Fitness (demo)", 40.7505, -73.9934, 120, "p-mike"),
    gym("g-garage", "John's “Garage Gym”", 40.7295, -73.9965, 100, "p-john", "pending"),
  ];
  // Mike splits time between two gyms; everyone else lifts at Iron Club.
  const gymFor = (userId: string) => (userId === "p-mike" && r() < 0.45 ? gyms[1] : gyms[0]);

  // Finished-week counts, oldest → newest. John flunked last week.
  const plan: Record<string, number[]> = {
    "p-andrew": [5, 6, 5, 4, 5, 5, 6, 5, 5],
    "p-mike": [6, 5, 5, 5, 7, 5, 6, 6, 5],
    "p-john": [3, 5, 2, 5, 4, 5, 6, 5, 3],
  };

  const checkIns: CheckIn[] = [];
  const at = (date: string, hour: number, userId: string) => {
    const t = new Date(midnightIn(date, tz).getTime() + hour * 3600000 + Math.floor(r() * 50) * 60000);
    if (t >= now) return;
    const g = gymFor(userId);
    const jitter = () => (r() - 0.5) * 0.0007;
    const lat = g.latitude + jitter();
    const lng = g.longitude + jitter();
    checkIns.push({
      id: uid(r),
      userId,
      latitude: lat,
      longitude: lng,
      accuracy: 8 + Math.round(r() * 20),
      distanceM: Math.round(distanceM(lat, lng, g.latitude, g.longitude)),
      radiusM: g.radiusM,
      gymId: g.id,
      gymName: g.name,
      manual: false,
      addedBy: null,
      note: null,
      checkedInAt: t.toISOString(),
    });
  };

  for (let w = 0; w < weeks; w++) {
    const wk = addDays(firstWeek, w * 7);
    for (const p of players) {
      const n = plan[p.id][w];
      const days = [0, 1, 2, 3, 4, 5, 6].sort(() => r() - 0.5);
      for (let i = 0; i < n; i++) {
        // >7 means a double day: second session in the evening
        const day = days[i % 7];
        at(addDays(wk, day), i >= 7 ? 18 : 6 + Math.floor(r() * 12), p.id);
      }
    }
  }

  // Current week: whatever days have already happened.
  const today = localDate(now, tz);
  for (let d = thisWeek; d < today; d = addDays(d, 1)) {
    at(d, 7, "p-andrew");
    if (r() > 0.35) at(d, 17, "p-mike");
  }

  checkIns.sort((a, b) => a.checkedInAt.localeCompare(b.checkedInAt));
  // Rotating daily challenge for the last two weeks: Andrew never misses,
  // Mike mostly, John… tries.
  const challengeStart = midnightIn(addDays(today, -14), tz).toISOString();
  const ch = (id: string, name: string, emoji: string, dailyTarget: number, unit: string, sortOrder: number): Challenge => ({
    id, name, emoji, dailyTarget, unit, archived: false, createdBy: "p-andrew", createdAt: challengeStart, sortOrder,
  });
  const challenges: Challenge[] = [
    ch("c-pushups", "Pushups", "💪", 100, "reps", 1),
    ch("c-situps", "Sit-ups", "🤸", 100, "reps", 2),
    ch("c-burpees", "Burpees", "🔥", 50, "reps", 3),
    ch("c-abs", "Abs", "⏱️", 10, "min", 4),
  ];
  const challengeLogs: ChallengeLog[] = [];
  const challengePicks: ChallengePick[] = [];
  const hitRate: Record<string, number> = { "p-andrew": 1, "p-mike": 0.8, "p-john": 0.45 };
  for (let back = 14; back >= 0; back--) {
    const day = addDays(today, -back);
    const c = randomPick(challenges, challengePicks[challengePicks.length - 1]?.challengeId, r)!;
    challengePicks.push({ day, challengeId: c.id });
    for (const p of players) {
      // today: still in progress for everyone
      const frac = back === 0 ? [0.5, 0.7, 0.2][players.indexOf(p)] : r() < hitRate[p.id] ? 1 + Math.floor(r() * 3) / 10 : 0.4 + Math.floor(r() * 5) / 10;
      let total = Math.round(c.dailyTarget * frac);
      let hour = 8;
      while (total > 0) {
        const set = Math.min(total, Math.max(1, Math.round(c.dailyTarget * [0.2, 0.25, 0.3, 0.5][Math.floor(r() * 4)])));
        const at = new Date(midnightIn(day, tz).getTime() + hour * 3600000);
        if (at < now) challengeLogs.push({ id: uid(r), challengeId: c.id, userId: p.id, amount: set, target: c.dailyTarget, day, loggedAt: at.toISOString() });
        total -= set;
        hour += 2;
      }
    }
  }
  // 75 Hard / Soft runs: Andrew on Day 23, Mike on Soft with a couple of misses,
  // John failed his first Hard attempt on Day 6 and is on attempt #2.
  const [hard, soft] = PRESETS;
  const programs: Program[] = [];
  const programDays: ProgramDay[] = [];
  const addRun = (
    id: string, userId: string, preset: typeof hard, startBack: number, attempt: number,
    status: Program["status"], dayDone: (i: number, ids: string[]) => string[], length = 75,
  ) => {
    const startDate = addDays(today, -startBack);
    programs.push({
      id, userId, name: `${length} ${preset.title}`, strict: preset.strict, lengthDays: length, tasks: preset.tasks,
      startDate, status, attempt, createdAt: midnightIn(startDate, tz).toISOString(),
      endedAt: status === "active" ? null : now.toISOString(),
    });
    const ids = preset.tasks.map((t) => t.id);
    for (let i = 0; i <= startBack; i++) {
      const done = dayDone(i, ids);
      if (done.length) programDays.push({ programId: id, day: addDays(startDate, i), done });
    }
  };
  addRun("r-andrew", "p-andrew", hard, 22, 1, "active", (i, ids) => (i === 22 ? ids.slice(0, 3) : ids));
  addRun("r-mike", "p-mike", soft, 9, 1, "active", (i, ids) => (i === 3 || i === 7 ? ids.slice(0, 2) : i === 9 ? [] : ids));
  addRun("r-john-1", "p-john", hard, 15, 1, "failed", (i, ids) => (i < 5 ? ids : i === 5 ? ids.slice(0, 4) : []));
  addRun("r-john-2", "p-john", hard, 2, 2, "active", (i, ids) => (i === 2 ? ids.slice(0, 1) : ids));

  // A bit of chat history.
  const chat: [string, number, string][] = [
    ["p-andrew", 26, "Week starts now. Nobody's buying lunch this time 😤"],
    ["p-mike", 25, "Says the guy who's been at 1/5 since Monday"],
    ["p-john", 24, "Gym at 6 tomorrow? I need a ride"],
    ["p-andrew", 23.5, "I'll grab you"],
    ["p-mike", 5, "Leg day. Pray for me"],
    ["p-john", 2, "Just hit 100 pushups. Fear me 💪"],
  ];
  const messages: ChatMessage[] = chat
    .map(([userId, hoursAgo, body], i) => ({ id: `m-${i}`, userId, body, deleted: false, createdAt: new Date(now.getTime() - hoursAgo * 3600000).toISOString() }))
    .filter((m) => m.createdAt < now.toISOString());
  const reactions: MessageReaction[] = [
    { messageId: "m-1", userId: "p-john", emoji: "😂" },
    { messageId: "m-1", userId: "p-andrew", emoji: "💀" },
    { messageId: "m-5", userId: "p-andrew", emoji: "🔥" },
    { messageId: "m-5", userId: "p-mike", emoji: "🔥" },
  ];

  const db: DemoDB = { players, checkIns, results: [], punishments: [], gyms, challenges, challengeLogs, challengePicks, programs, programDays, messages, reactions, settings };
  freeze(db, now);
  // Older debts were paid off; the most recent two are still owed.
  const payers = ["p-mike", "p-andrew", "p-john"];
  db.punishments.slice(0, -2).forEach((p, i) => {
    p.status = "done";
    p.completedBy = payers[i % payers.length];
    p.completedAt = new Date(midnightIn(addDays(p.weekStart, 9 + (i % 3)), tz).getTime() + (7 + 4 * (i % 3)) * 3600000).toISOString();
    p.doneBy = owersOf(db, p.weekStart).map((userId) => ({ userId, at: p.completedAt! }));
  });
  return db;
}

/** Who owes a week's punishment: everyone who played it (mirrors weekly_results with exempt = false). */
function owersOf(db: DemoDB, wk: string): string[] {
  return db.results.filter((r) => r.weekStart === wk && !r.exempt).map((r) => r.userId);
}

/** Done once everyone who owes it has ticked (mirrors app_private.sync_punishment). */
function syncPunishment(db: DemoDB, p: Punishment) {
  const owers = owersOf(db, p.weekStart);
  const ticks = p.doneBy.filter((d) => owers.includes(d.userId)).sort((a, b) => a.at.localeCompare(b.at));
  const done = owers.length > 0 && ticks.length >= owers.length;
  p.status = done ? "done" : "owed";
  p.completedAt = done ? ticks[ticks.length - 1].at : null;
  p.completedBy = done ? ticks[ticks.length - 1].userId : null;
}

/** Freeze finished weeks, mirroring public.finalize_past_weeks(). */
function freeze(db: DemoDB, now: Date) {
  const tz = db.settings.timezone;
  const cur = weekKey(now, tz);
  const first = db.players.map((p) => localDate(p.createdAt, tz)).sort()[0];
  if (!first) return false;
  let changed = false;
  for (let wk = weekStartOf(first); wk < cur; wk = addDays(wk, 7)) {
    if (db.results.some((r) => r.weekStart === wk)) continue;
    for (const p of db.players) {
      if (localDate(p.createdAt, tz) > wk) continue; // join week is a warm-up
      const count = db.checkIns.filter((c) => c.userId === p.id && weekKey(c.checkedInAt, tz) === wk).length;
      const requirement = p.weeklyRequirement ?? db.settings.weeklyRequirement;
      const completed = count >= requirement;
      const res: WeekResult = {
        weekStart: wk,
        userId: p.id,
        count,
        requirement,
        completed,
        punishment: completed || p.paused ? null : db.settings.punishment,
        exempt: !!p.paused,
      };
      db.results.push(res);
      changed = true;
    }
    // Anyone short (and not paused) → the whole group owes the punishment.
    if (db.results.some((r) => r.weekStart === wk && !r.completed && !r.exempt)) {
      const p: Punishment = { weekStart: wk, text: db.settings.punishment, status: "owed", completedAt: null, completedBy: null, doneBy: [] };
      db.punishments.push(p);
    }
  }
  return changed;
}

/** Re-count a frozen week after a manual add/remove (mirrors app_private.refreeze_week). */
function refreeze(db: DemoDB, wk: string) {
  const tz = db.settings.timezone;
  const rows = db.results.filter((r) => r.weekStart === wk);
  if (!rows.length) return; // live week, nothing frozen
  for (const r of rows) {
    r.count = db.checkIns.filter((c) => c.userId === r.userId && weekKey(c.checkedInAt, tz) === wk).length;
    r.completed = r.count >= r.requirement;
    r.punishment = r.completed || r.exempt ? null : (r.punishment ?? db.settings.punishment);
  }
  const failed = rows.some((r) => !r.completed && !r.exempt);
  const debt = db.punishments.find((p) => p.weekStart === wk);
  if (failed && !debt) {
    db.punishments.push({ weekStart: wk, text: db.settings.punishment, status: "owed", completedAt: null, completedBy: null, doneBy: [] });
  } else if (!failed && debt?.status === "owed") {
    db.punishments = db.punishments.filter((p) => p !== debt);
  }
}

function read(): DemoDB {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const db: DemoDB = { punishments: [], gyms: [], challenges: [], challengeLogs: [], challengePicks: [], programs: [], programDays: [], messages: [], reactions: [], ...JSON.parse(raw) };
      // Demo data saved before per-person punishments: a done week was done by everyone.
      for (const p of db.punishments) p.doneBy ??= p.status === "done" ? owersOf(db, p.weekStart).map((userId) => ({ userId, at: p.completedAt ?? p.weekStart })) : [];
      return db;
    }
  } catch {
    /* fall through to a fresh seed */
  }
  const db = seed();
  write(db);
  return db;
}

function write(db: DemoDB) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* storage full or blocked — demo keeps working in memory for this load */
  }
}

export function resetDemo() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function createDemoBackend(): Backend {
  const listeners = new Set<(s: Session | null) => void>();
  const currentSession = (): Session | null => {
    try {
      const id = localStorage.getItem(SESSION_KEY);
      return id && read().players.some((p) => p.id === id) ? { userId: id } : null;
    } catch {
      return null;
    }
  };
  /** The signed-in player. */
  const who = (db: DemoDB) => db.players.find((p) => p.id === currentSession()?.userId) ?? null;
  const emit = () => listeners.forEach((l) => l(currentSession()));

  return {
    mode: "demo",
    async getSession() {
      return currentSession();
    },
    storedUserId() {
      return currentSession()?.userId ?? null;
    },
    onAuthChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    /** Demo: `email` is the player id to play as. */
    async signIn(playerId) {
      localStorage.setItem(SESSION_KEY, playerId);
      emit();
    },
    async signUp() {
      throw new Error("Sign-up needs Supabase. In demo mode, pick a player.");
    },
    async signOut() {
      localStorage.removeItem(SESSION_KEY);
      emit();
    },
    async finalizeWeeks() {
      const db = read();
      if (!freeze(db, new Date())) return 0;
      write(db);
      return 1;
    },
    async load() {
      const db = read();
      todaysPick(db);
      return structuredClone(db);
    },
    async checkIn({ latitude, longitude, accuracy }): Promise<CheckInResult> {
      await new Promise((r) => setTimeout(r, 450)); // feel like a network hop
      const session = currentSession();
      if (!session) return { ok: false, code: "not_authenticated" };
      const db = read();
      const s = db.settings;
      if (accuracy != null && accuracy > 1000) return { ok: false, code: "low_accuracy", accuracy: Math.round(accuracy) };
      const m = matchGym(db.gyms, latitude, longitude);
      if (m.kind === "none") return { ok: false, code: "no_gym" };
      if (m.kind === "pending") return { ok: false, code: "gym_pending", gymName: m.gym.name };
      if (m.kind === "too_far")
        return { ok: false, code: "too_far", distance: Math.round(m.distance), radius: m.gym.radiusM, gymName: m.gym.name };
      const d = m.distance;
      const last = db.checkIns.filter((c) => c.userId === session.userId).at(-1);
      const next = last ? new Date(last.checkedInAt).getTime() + s.cooldownHours * 3600000 : 0;
      if (next > Date.now()) return { ok: false, code: "cooldown", nextAllowedAt: new Date(next).toISOString() };
      const checkIn: CheckIn = {
        id: crypto.randomUUID?.() ?? String(Date.now()),
        userId: session.userId,
        latitude,
        longitude,
        accuracy,
        distanceM: Math.round(d * 10) / 10,
        radiusM: m.gym.radiusM,
        gymId: m.gym.id,
        gymName: m.gym.name,
        manual: false,
        addedBy: null,
        note: null,
        checkedInAt: new Date().toISOString(),
      };
      db.checkIns.push(checkIn);
      write(db);
      return { ok: true, checkIn };
    },
    async updateSettings(patch) {
      const db = read();
      if (!who(db)?.isOwner) throw new Error("Only the club owner can change these settings.");
      db.settings = { ...db.settings, ...patch };
      write(db);
    },
    async addGym(input: GymInput) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const db = read();
      const admin = db.players.find((p) => p.id === session.userId)?.isAdmin ?? false;
      const g: Gym = {
        id: crypto.randomUUID?.() ?? String(Date.now()),
        name: input.name.trim(),
        latitude: input.latitude,
        longitude: input.longitude,
        radiusM: input.radiusM,
        status: admin ? "approved" : "pending",
        createdBy: session.userId,
        approvedBy: admin ? session.userId : null,
        archived: false,
        createdAt: new Date().toISOString(),
      };
      db.gyms.push(g);
      write(db);
      return g;
    },
    async approveGym(id) {
      const session = currentSession();
      const db = read();
      const g = db.gyms.find((x) => x.id === id && !x.archived);
      if (!session || !g) throw new Error("That gym doesn't exist anymore.");
      if (g.createdBy === session.userId) throw new Error("Someone else has to approve a gym you added.");
      g.status = "approved";
      g.approvedBy = session.userId;
      write(db);
    },
    async updateGym(id, input) {
      const session = currentSession();
      const db = read();
      const g = db.gyms.find((x) => x.id === id && !x.archived);
      if (!session || !g) throw new Error("That gym doesn't exist anymore.");
      const me = who(db);
      if (!me?.isOwner && !(g.status === "pending" && (me?.isAdmin || g.createdBy === session.userId)))
        throw new Error("Only the club owner can change an approved gym. Admins and whoever added it can handle pending ones.");
      Object.assign(g, { name: input.name.trim(), latitude: input.latitude, longitude: input.longitude, radiusM: input.radiusM });
      write(db);
    },
    async archiveGym(id) {
      const session = currentSession();
      const db = read();
      const g = db.gyms.find((x) => x.id === id && !x.archived);
      if (!session || !g) throw new Error("That gym doesn't exist anymore.");
      const me = who(db);
      if (!me?.isOwner && g.createdBy !== session.userId && !(me?.isAdmin && g.status === "pending"))
        throw new Error("Only the club owner can remove an approved gym someone else added.");
      g.archived = true;
      write(db);
    },
    async setPlayerAdmin(id, admin) {
      const db = read();
      if (!who(db)?.isOwner) throw new Error("Only the club owner can change who's admin.");
      const p = db.players.find((x) => x.id === id);
      if (!p) throw new Error("That player doesn't exist.");
      if (p.isOwner) throw new Error("The club owner is always an admin.");
      p.isAdmin = admin;
      write(db);
    },
    async setPlayerPaused(id, paused) {
      const session = currentSession();
      const db = read();
      const me = who(db);
      if (!session || !me?.isAdmin) throw new Error("Only an admin can pause a player.");
      if (!me.isOwner && (id === me.id || db.players.find((x) => x.id === id)?.isOwner)) throw new Error("Admins can't pause themselves or the club owner.");
      const p = db.players.find((x) => x.id === id);
      if (!p) throw new Error("That player doesn't exist.");
      p.paused = paused;
      write(db);
    },
    async setPlayerRequirement(id, requirement) {
      const session = currentSession();
      const db = read();
      if (!session || !who(db)?.isOwner) throw new Error("Only the club owner can change someone's goal.");
      if (requirement != null && (requirement < 1 || requirement > 14)) throw new Error("Pick a goal between 1 and 14.");
      const p = db.players.find((x) => x.id === id);
      if (!p) throw new Error("That player doesn't exist.");
      p.weeklyRequirement = requirement;
      write(db);
    },
    async adminCheckIn({ userId, gym, at, note }) {
      const session = currentSession();
      const db = read();
      if (!session || !who(db)?.isOwner) throw new Error("Only the club owner can add or remove check-ins for someone.");
      const g = "id" in gym ? db.gyms.find((x) => x.id === gym.id && x.status === "approved" && !x.archived) : null;
      if ("id" in gym && !g) throw new Error("Pick an approved gym.");
      const spot = g ?? ("name" in gym ? gym.location : null);
      const t = new Date(at).getTime();
      if (t > Date.now() + 5 * 60000) throw new Error("That time is in the future.");
      if (t < Date.now() - 14 * 86400000) throw new Error("You can only go back 14 days.");
      const window = db.settings.cooldownHours * 3600000;
      if (db.checkIns.some((c) => c.userId === userId && Math.abs(new Date(c.checkedInAt).getTime() - t) < window))
        throw new Error("They already have a check-in within the cooldown window of that time.");
      db.checkIns.push({
        id: crypto.randomUUID?.() ?? String(Date.now()),
        userId,
        latitude: spot?.latitude ?? null,
        longitude: spot?.longitude ?? null,
        accuracy: null,
        distanceM: null,
        radiusM: g?.radiusM ?? null,
        gymId: g?.id ?? null,
        gymName: "name" in gym ? gym.name.trim() : g!.name,
        manual: true,
        addedBy: session.userId,
        note: note.trim() || null,
        checkedInAt: new Date(t).toISOString(),
      });
      db.checkIns.sort((a, b) => a.checkedInAt.localeCompare(b.checkedInAt));
      refreeze(db, weekKey(new Date(t), db.settings.timezone));
      write(db);
    },
    async adminRemoveCheckIn(id) {
      const session = currentSession();
      const db = read();
      if (!session || !who(db)?.isOwner) throw new Error("Only the club owner can add or remove check-ins for someone.");
      const c = db.checkIns.find((x) => x.id === id && x.manual);
      if (!c) throw new Error("That check-in is already gone (only manual ones can be removed).");
      db.checkIns = db.checkIns.filter((x) => x !== c);
      refreeze(db, weekKey(c.checkedInAt, db.settings.timezone));
      write(db);
    },
    async logChallenge(challengeId, amount) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const db = read();
      const c = db.challenges.find((x) => x.id === challengeId && !x.archived);
      if (!c) throw new Error("That challenge is gone.");
      if (!Number.isFinite(amount) || amount < 1 || amount > 100000) throw new Error("Enter a number above zero.");
      if (db.settings.challengeRotation && todaysPick(db)?.id !== c.id)
        throw new Error("That's not today's challenge. Today's is up top.");
      db.challengeLogs.push({
        id: crypto.randomUUID?.() ?? String(Date.now()),
        challengeId,
        userId: session.userId,
        amount: Math.round(amount),
        target: c.dailyTarget,
        day: localDate(new Date(), db.settings.timezone),
        loggedAt: new Date().toISOString(),
      });
      write(db);
    },
    async deleteChallengeLog(id) {
      const session = currentSession();
      const db = read();
      const yesterday = addDays(localDate(new Date(), db.settings.timezone), -1);
      const l = db.challengeLogs.find((x) => x.id === id && x.userId === session?.userId && x.day >= yesterday);
      if (!l) throw new Error("That set is too old to undo.");
      db.challengeLogs = db.challengeLogs.filter((x) => x !== l);
      write(db);
    },
    async saveChallenge({ id, name, emoji, dailyTarget, unit }) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const db = read();
      if (id) {
        const c = db.challenges.find((x) => x.id === id && !x.archived);
        if (!c) throw new Error("That challenge is gone.");
        Object.assign(c, { name: name.trim(), emoji: emoji.trim() || c.emoji, dailyTarget, unit: unit.trim() || c.unit });
      } else {
        if (db.challenges.filter((c) => !c.archived).length >= 10) throw new Error("That's a lot of challenges. Retire one first.");
        db.challenges.push({
          id: crypto.randomUUID?.() ?? String(Date.now()),
          name: name.trim(),
          emoji: emoji.trim() || "💪",
          dailyTarget,
          unit: unit.trim() || "reps",
          archived: false,
          sortOrder: Math.max(0, ...db.challenges.map((x) => x.sortOrder)) + 1,
          createdBy: session.userId,
          createdAt: new Date().toISOString(),
        });
      }
      write(db);
    },
    async sendMessage(body) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const text = body.trim();
      if (!text) throw new Error("Type something first.");
      if (text.length > 1000) throw new Error("Keep it under 1,000 characters.");
      const db = read();
      db.messages.push({ id: crypto.randomUUID?.() ?? String(Date.now()), userId: session.userId, body: text, deleted: false, createdAt: new Date().toISOString() });
      write(db);
    },
    async deleteMessage(id) {
      const session = currentSession();
      const db = read();
      const admin = db.players.find((p) => p.id === session?.userId)?.isAdmin;
      const m = db.messages.find((x) => x.id === id && !x.deleted && (x.userId === session?.userId || admin));
      if (!m) throw new Error("That message is gone.");
      m.deleted = true;
      m.body = "·";
      db.reactions = db.reactions.filter((r) => r.messageId !== id);
      write(db);
    },
    async toggleReaction(messageId, emoji) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const db = read();
      if (!db.messages.some((m) => m.id === messageId && !m.deleted)) throw new Error("That message is gone.");
      const mine = (r: MessageReaction) => r.messageId === messageId && r.userId === session.userId && r.emoji === emoji;
      if (db.reactions.some(mine)) db.reactions = db.reactions.filter((r) => !mine(r));
      else db.reactions.push({ messageId, userId: session.userId, emoji });
      write(db);
    },
    async startProgram({ name, strict, lengthDays, tasks, startTomorrow }) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const db = read();
      if (!tasks.length || tasks.length > 10) throw new Error("Add between 1 and 10 daily tasks.");
      if (lengthDays < 7 || lengthDays > 365) throw new Error("Pick a length between 7 and 365 days.");
      if (db.programs.filter((p) => p.userId === session.userId && p.status === "active").length >= 3)
        throw new Error("You already have 3 runs going. Finish or quit one first.");
      const prev = db.programs.filter((p) => p.userId === session.userId && p.name.toLowerCase() === name.trim().toLowerCase()).length;
      const today = localDate(new Date(), db.settings.timezone);
      db.programs.push({
        id: crypto.randomUUID?.() ?? String(Date.now()),
        userId: session.userId,
        name: name.trim(),
        strict,
        lengthDays,
        tasks,
        startDate: startTomorrow ? addDays(today, 1) : today,
        status: "active",
        attempt: prev + 1,
        createdAt: new Date().toISOString(),
        endedAt: null,
      });
      write(db);
    },
    async toggleProgramTask(programId, day, taskId, done) {
      const session = currentSession();
      const db = read();
      const p = db.programs.find((x) => x.id === programId && x.userId === session?.userId && x.status === "active");
      if (!p) throw new Error("That run isn't active anymore.");
      const today = localDate(new Date(), db.settings.timezone);
      if (day > today || day < addDays(today, -1)) throw new Error("That day is locked. You can only tick today or yesterday.");
      if (day < p.startDate || day > addDays(p.startDate, p.lengthDays - 1)) throw new Error("That day isn't part of this run.");
      let row = db.programDays.find((d) => d.programId === programId && d.day === day);
      if (!row) db.programDays.push((row = { programId, day, done: [] }));
      row.done = done ? [...new Set([...row.done, taskId])] : row.done.filter((t) => t !== taskId);
      write(db);
    },
    async endProgram(programId, status) {
      const session = currentSession();
      const db = read();
      const p = db.programs.find((x) => x.id === programId && x.userId === session?.userId && x.status === "active");
      if (!p) throw new Error("That run isn't active anymore.");
      p.status = status;
      p.endedAt = new Date().toISOString();
      write(db);
    },
    async archiveChallenge(id) {
      const db = read();
      const c = db.challenges.find((x) => x.id === id && !x.archived);
      if (!c) throw new Error("That challenge is gone.");
      c.archived = true;
      write(db);
    },
    async setPunishmentCheckoff(weekStart, userId, done) {
      const session = currentSession();
      if (!session) throw new Error("Sign in first.");
      const db = read();
      const me = who(db);
      if (userId !== session.userId && !me?.isOwner) throw new Error("Only the club owner can tick someone else's off.");
      freeze(db, new Date());
      const p = db.punishments.find((x) => x.weekStart === weekStart);
      if (!p) throw new Error("That punishment isn't there anymore.");
      if (!owersOf(db, weekStart).includes(userId)) throw new Error("They didn't play that week, so they don't owe this one.");
      p.doneBy = p.doneBy.filter((d) => d.userId !== userId);
      if (done) p.doneBy.push({ userId, at: new Date().toISOString() });
      syncPunishment(db, p);
      write(db);
    },
    async updatePlayer(id, patch) {
      const db = read();
      const me = who(db);
      if (!me || (me.id !== id && !me.isOwner)) throw new Error("You can only edit your own profile.");
      db.players = db.players.map((p) => (p.id === id ? { ...p, ...patch } : p));
      write(db);
    },
    async uploadPhoto(userId, photo) {
      const me = who(read());
      if (!me || (me.id !== userId && !me.isOwner)) throw new Error("You can only change your own photo.");
      // Demo: keep the (small) photo right in the browser as a data link.
      return await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error("Couldn't read the photo."));
        r.readAsDataURL(photo);
      });
    },
    async removeOldPhotos() {
      /* nothing stored separately in the demo */
    },
    subscribe(cb) {
      const onStorage = (e: StorageEvent) => e.key === KEY && cb();
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
  };
}
