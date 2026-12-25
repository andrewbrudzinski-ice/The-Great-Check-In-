import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_SETTINGS, SUPABASE_ANON_KEY, SUPABASE_URL } from "../config";
import type { AppData, Challenge, ChallengeLog, ChallengePick, ChatMessage, MessageReaction, Program, ProgramDay, CheckIn, CheckInResult, Gym, Player, Punishment, Settings, WeekResult } from "../types";
import { loginEmail } from "../login-name";
import { localDate } from "../week";

/** Past picks with today's (from todays_challenge()) folded in. */
function withToday(picks: ChallengePick[], todayId: string | null, tz: string): ChallengePick[] {
  if (!todayId) return picks;
  const day = localDate(new Date(), tz);
  return [...picks.filter((p) => p.day !== day), { day, challengeId: todayId }];
}
import type { Backend, GymInput, Session } from "./types";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const toPlayer = (r: Row): Player => ({
  id: r.id,
  name: r.name,
  avatar: r.avatar,
  color: r.color,
  isAdmin: r.is_admin,
  // Before migration 009 there was no owner column: the admin was in charge.
  isOwner: r.is_owner ?? r.is_admin,
  createdAt: r.created_at,
  weeklyRequirement: r.weekly_requirement ?? null,
  paused: !!r.paused,
});

const toCheckIn = (r: Row): CheckIn => ({
  id: r.id,
  userId: r.user_id,
  latitude: r.latitude,
  longitude: r.longitude,
  accuracy: r.accuracy,
  distanceM: r.distance_m,
  radiusM: r.radius_m ?? null,
  gymId: r.gym_id ?? null,
  gymName: r.gym_name,
  manual: !!r.manual,
  addedBy: r.added_by ?? null,
  note: r.note ?? null,
  checkedInAt: new Date(r.checked_in_at).toISOString(),
});

const toSettings = (r: Row | null): Settings =>
  r
    ? {
        appTitle: r.app_title,
        appSubtitle: r.app_subtitle,
        checkInRadius: r.check_in_radius,
        weeklyRequirement: r.weekly_requirement,
        cooldownHours: Number(r.cooldown_hours),
        punishment: r.punishment,
        timezone: r.timezone,
        // Older databases (before the rotation migration) do every challenge daily.
        challengeRotation: r.challenge_rotation ?? false,
      }
    : DEFAULT_SETTINGS;

const SETTINGS_COLUMNS: Record<keyof Settings, string> = {
  appTitle: "app_title",
  appSubtitle: "app_subtitle",
  checkInRadius: "check_in_radius",
  weeklyRequirement: "weekly_requirement",
  cooldownHours: "cooldown_hours",
  punishment: "punishment",
  timezone: "timezone",
  challengeRotation: "challenge_rotation",
};

const toGym = (r: Row): Gym => ({
  id: r.id,
  name: r.name,
  latitude: r.latitude,
  longitude: r.longitude,
  radiusM: r.radius_m,
  status: r.status,
  createdBy: r.created_by,
  approvedBy: r.approved_by,
  archived: r.archived,
  createdAt: r.created_at,
});

const ADMIN_CHECK_IN_ERRORS: Record<string, string> = {
  forbidden: "Only the club owner can add or remove check-ins for someone.",
  no_player: "That player doesn't exist.",
  no_gym: "Pick an approved gym.",
  bad_gym: "Check the gym's name (up to 60 letters) and location.",
  future: "That time is in the future.",
  too_old: "You can only go back 14 days.",
  duplicate: "They already have a check-in within the cooldown window of that time.",
  not_found: "That check-in is already gone (only manual ones can be removed).",
};

const GYM_ERRORS: Record<string, string> = {
  own_gym: "Someone else has to approve a gym you added.",
  forbidden: "Only the club owner can change an approved gym. Admins and whoever added it can handle pending ones.",
  not_found: "That gym doesn't exist anymore.",
  too_many: "That's a lot of gyms. Archive some first.",
  not_authenticated: "Sign in first.",
};

const toChallenge = (r: Row): Challenge => ({
  id: r.id,
  name: r.name,
  emoji: r.emoji,
  dailyTarget: r.daily_target,
  unit: r.unit,
  archived: r.archived,
  createdBy: r.created_by,
  createdAt: r.created_at,
  sortOrder: r.sort_order ?? 0,
});

const toChallengeLog = (r: Row): ChallengeLog => ({
  id: r.id,
  challengeId: r.challenge_id,
  userId: r.user_id,
  amount: r.amount,
  target: r.target,
  day: r.day,
  loggedAt: r.logged_at,
});

const toProgram = (r: Row): Program => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  strict: r.strict,
  lengthDays: r.length_days,
  tasks: r.tasks,
  startDate: r.start_date,
  status: r.status,
  attempt: r.attempt,
  createdAt: r.created_at,
  endedAt: r.ended_at,
});

const toProgramDay = (r: Row): ProgramDay => ({ programId: r.program_id, day: r.day, done: r.done ?? [] });

const toMessage = (r: Row): ChatMessage => ({ id: r.id, userId: r.user_id, body: r.body, deleted: r.deleted, createdAt: r.created_at });
const toReaction = (r: Row): MessageReaction => ({ messageId: r.message_id, userId: r.user_id, emoji: r.emoji });

const CHAT_ERRORS: Record<string, string> = {
  empty: "Type something first.",
  too_long: "Keep it under 1,000 characters.",
  slow_down: "Easy. Too many messages too fast.",
  not_found: "That message is gone.",
  bad_emoji: "That reaction isn't available.",
  not_authenticated: "Sign in first.",
};

const PUNISHMENT_ERRORS: Record<string, string> = {
  forbidden: "Only the club owner can tick someone else's off.",
  not_owed: "They didn't play that week, so they don't owe this one.",
  not_found: "That punishment isn't there anymore.",
  not_authenticated: "Sign in first.",
};

/** Supabase Storage bucket for profile photos (migration 010). */
const PHOTO_BUCKET = "avatars";

/** Chat history: the latest 300 messages is plenty for a club chat. */
const CHAT_HISTORY = 300;

const PROGRAM_ERRORS: Record<string, string> = {
  not_found: "That run isn't active anymore.",
  locked: "That day is locked. You can only tick today or yesterday.",
  out_of_range: "That day isn't part of this run.",
  bad_task: "That task isn't part of this run.",
  bad_tasks: "Add between 1 and 10 daily tasks.",
  bad_length: "Pick a length between 7 and 365 days.",
  too_many: "You already have 3 runs going. Finish or quit one first.",
  not_authenticated: "Sign in first.",
};

const CHALLENGE_ERRORS: Record<string, string> = {
  not_found: "That challenge is gone (or that set is too old to undo).",
  not_today: "That's not today's challenge. Today's is up top.",
  bad_amount: "Enter a number above zero.",
  too_many: "That's a lot of challenges. Retire one first.",
  not_authenticated: "Sign in first.",
};

/** Supabase caps a select at 1000 rows by default — page through. */
async function selectAll(
  sb: SupabaseClient,
  table: string,
  columns: string,
  order: string,
  since?: { column: string; value: string },
): Promise<Row[]> {
  const out: Row[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    let query = sb.from(table).select(columns);
    if (since) query = query.gte(since.column, since.value);
    const { data, error } = await query.order(order).range(from, from + page - 1);
    if (error) throw error;
    out.push(...((data as unknown as Row[]) ?? []));
    if (!data || data.length < page) return out;
  }
}

export function createSupabaseBackend(): Backend {
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  // Where supabase-js keeps the login on this phone (its default key for this project).
  const authKey = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

  const toSession = (s: { user: { id: string; email?: string } } | null): Session | null =>
    s ? { userId: s.user.id, email: s.user.email } : null;

  async function gymRpc(fn: string, args: Record<string, unknown>): Promise<Row> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    const r = data as Row;
    if (!r?.ok) throw new Error(GYM_ERRORS[r?.code] ?? "Couldn't update the gym.");
    return r;
  }

  async function chatRpc(fn: string, args: Record<string, unknown>): Promise<Row> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (/could not find the function/i.test(error.message))
        throw new Error("Chat isn't set up in the database yet. Run supabase/migrations/006_club_chat.sql.");
      throw new Error(error.message);
    }
    const r = data as Row;
    if (!r?.ok) throw new Error(CHAT_ERRORS[r?.code] ?? "Couldn't send that.");
    return r;
  }

  async function programRpc(fn: string, args: Record<string, unknown>): Promise<Row> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (/could not find the function/i.test(error.message))
        throw new Error("75 Hard isn't set up in the database yet. Run supabase/migrations/004_programs.sql.");
      throw new Error(error.message);
    }
    const r = data as Row;
    if (!r?.ok) throw new Error(PROGRAM_ERRORS[r?.code] ?? "Couldn't save that.");
    return r;
  }

  async function challengeRpc(fn: string, args: Record<string, unknown>): Promise<Row> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (/could not find the function/i.test(error.message))
        throw new Error("Challenges aren't set up in the database yet. Run supabase/migrations/003_daily_challenges.sql.");
      throw new Error(error.message);
    }
    const r = data as Row;
    if (!r?.ok) throw new Error(CHALLENGE_ERRORS[r?.code] ?? "Couldn't save that.");
    return r;
  }

  return {
    mode: "supabase",

    async getSession() {
      const { data } = await sb.auth.getSession();
      return toSession(data.session);
    },

    storedUserId() {
      try {
        return JSON.parse(localStorage.getItem(authKey) ?? "null")?.user?.id ?? null;
      } catch {
        return null;
      }
    },

    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, s) => cb(toSession(s)));
      return () => data.subscription.unsubscribe();
    },

    async signIn(name, password) {
      const { error } = await sb.auth.signInWithPassword({ email: loginEmail(name), password });
      if (error) {
        throw new Error(/invalid login credentials/i.test(error.message) ? "Wrong name or password." : error.message);
      }
    },

    async signUp({ name, password, inviteCode }) {
      const { data, error } = await sb.auth.signUp({
        email: loginEmail(name),
        password,
        options: { data: { name: name.trim(), invite_code: inviteCode } },
      });
      if (error) {
        if (/database error/i.test(error.message)) throw new Error("That invite code didn't work.");
        if (/already registered|already exists/i.test(error.message)) throw new Error("That name is taken. Try another.");
        if (/password/i.test(error.message)) throw new Error("Password needs at least 6 characters.");
        throw new Error(error.message);
      }
      if (!data.session) {
        // Name logins can't receive mail, so email confirmation must be off.
        throw new Error("Account created, but Supabase is waiting for an email confirmation that can't arrive. Ask the admin to turn off \"Confirm email\" in Supabase, then sign in.");
      }
      return { needsConfirmation: false };
    },

    async signOut() {
      await sb.auth.signOut();
    },

    async finalizeWeeks() {
      const { data, error } = await sb.rpc("finalize_past_weeks");
      if (error) console.warn("finalize_past_weeks failed", error.message);
      return typeof data === "number" ? data : 0;
    },

    async load(): Promise<AppData> {
      const [players, checkIns, settings, results, punishments, gyms, challenges, challengeLogs, programs, programDays, messages, reactions, picks, todayPick, checkoffs] = await Promise.all([
        selectAll(sb, "users", "*", "created_at"),
        selectAll(sb, "check_ins", "*", "checked_in_at"),
        sb.from("settings").select("*").eq("id", 1).maybeSingle(),
        selectAll(sb, "weekly_results", "*, weeks!inner(start_date)", "created_at"),
        selectAll(sb, "punishments", "*, weeks!inner(start_date)", "created_at"),
        selectAll(sb, "gyms", "*", "created_at"),
        // Tolerate a database that hasn't had the challenges migration yet.
        selectAll(sb, "challenges", "*", "created_at").catch(() => []),
        // All of it: profiles show lifetime totals and best streaks (a few thousand rows a year).
        selectAll(sb, "challenge_logs", "*", "logged_at").catch(() => []),
        // Tolerate a database that hasn't had the programs migration yet.
        selectAll(sb, "programs", "*", "created_at").catch(() => []),
        selectAll(sb, "program_days", "*", "day").catch(() => []),
        // Tolerate a database that hasn't had the chat migration yet.
        sb
          .from("messages")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(CHAT_HISTORY)
          .then(({ data, error }) => (error ? [] : ((data as Row[]) ?? []).reverse())),
        selectAll(sb, "message_reactions", "*", "created_at").catch(() => []),
        // Random daily challenge: past picks, plus today's (picked now if nobody has yet).
        selectAll(sb, "challenge_days", "*", "day").catch(() => []),
        sb.rpc("todays_challenge").then(({ data, error }) => (error ? null : ((data as string | null) ?? null))),
        // Tolerate a database that hasn't had the per-person punishments migration yet.
        selectAll(sb, "punishment_checkoffs", "*", "done_at").catch(() => []),
      ]);
      if (settings.error) throw settings.error;
      return {
        players: players.map(toPlayer),
        checkIns: checkIns.map(toCheckIn),
        settings: toSettings(settings.data),
        gyms: gyms.map(toGym),
        challenges: challenges.map(toChallenge),
        challengeLogs: challengeLogs.map(toChallengeLog),
        challengePicks: withToday(
          picks.map((r: Row) => ({ day: r.day, challengeId: r.challenge_id })),
          todayPick,
          toSettings(settings.data).timezone,
        ),
        programs: programs.map(toProgram),
        programDays: programDays.map(toProgramDay),
        messages: messages.map(toMessage),
        reactions: reactions.map(toReaction),
        punishments: punishments.map(
          (r): Punishment => ({
            weekStart: r.weeks.start_date,
            text: r.punishment,
            status: r.status,
            completedAt: r.completed_at,
            completedBy: r.completed_by,
            doneBy: checkoffs.filter((c: Row) => c.punishment_id === r.id).map((c: Row) => ({ userId: c.user_id, at: c.done_at })),
          }),
        ),
        results: results.map(
          (r): WeekResult => ({
            weekStart: r.weeks.start_date,
            userId: r.user_id,
            count: r.check_in_count,
            requirement: r.requirement,
            completed: r.completed,
            punishment: r.punishment,
            exempt: !!r.exempt,
          }),
        ),
      };
    },

    async checkIn({ latitude, longitude, accuracy }): Promise<CheckInResult> {
      const { data, error } = await sb.rpc("check_in", {
        p_latitude: latitude,
        p_longitude: longitude,
        p_accuracy: accuracy,
      });
      if (error) return { ok: false, code: "error", message: error.message };
      const r = data as Row;
      if (r.ok) return { ok: true, checkIn: toCheckIn(r.check_in) };
      switch (r.code) {
        case "too_far":
          return { ok: false, code: "too_far", distance: r.distance, radius: r.radius, gymName: r.gym_name };
        case "gym_pending":
          return { ok: false, code: "gym_pending", gymName: r.gym_name };
        case "cooldown":
          return { ok: false, code: "cooldown", nextAllowedAt: new Date(r.next_allowed_at).toISOString() };
        case "low_accuracy":
          return { ok: false, code: "low_accuracy", accuracy: r.accuracy };
        default:
          return { ok: false, code: r.code };
      }
    },

    async updateSettings(patch) {
      const row: Row = { updated_at: new Date().toISOString() };
      for (const [k, v] of Object.entries(patch)) row[SETTINGS_COLUMNS[k as keyof Settings]] = v;
      const { data, error } = await sb.from("settings").update(row).eq("id", 1).select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error("Only an admin can change these settings.");
    },

    async addGym(input) {
      const r = await gymRpc("add_gym", { p_name: input.name, p_latitude: input.latitude, p_longitude: input.longitude, p_radius: input.radiusM });
      return toGym(r.gym);
    },

    async approveGym(id) {
      await gymRpc("approve_gym", { p_gym: id });
    },

    async updateGym(id, input: GymInput) {
      await gymRpc("update_gym", { p_gym: id, p_name: input.name, p_latitude: input.latitude, p_longitude: input.longitude, p_radius: input.radiusM });
    },

    async logChallenge(challengeId, amount) {
      await challengeRpc("log_challenge", { p_challenge: challengeId, p_amount: amount });
    },

    async deleteChallengeLog(id) {
      await challengeRpc("delete_challenge_log", { p_log: id });
    },

    async saveChallenge({ id, name, emoji, dailyTarget, unit }) {
      await challengeRpc("save_challenge", { p_id: id ?? null, p_name: name, p_emoji: emoji, p_target: dailyTarget, p_unit: unit });
    },

    async sendMessage(body) {
      await chatRpc("send_message", { p_body: body });
    },

    async deleteMessage(id) {
      await chatRpc("delete_message", { p_message: id });
    },

    async toggleReaction(messageId, emoji) {
      await chatRpc("toggle_reaction", { p_message: messageId, p_emoji: emoji });
    },

    async startProgram({ name, strict, lengthDays, tasks, startTomorrow }) {
      await programRpc("start_program", { p_name: name, p_strict: strict, p_length: lengthDays, p_tasks: tasks, p_start_tomorrow: startTomorrow });
    },

    async toggleProgramTask(programId, day, taskId, done) {
      await programRpc("toggle_program_task", { p_program: programId, p_day: day, p_task: taskId, p_done: done });
    },

    async endProgram(programId, status) {
      await programRpc("end_program", { p_program: programId, p_status: status });
    },

    async archiveChallenge(id) {
      await challengeRpc("archive_challenge", { p_id: id });
    },


    async archiveGym(id) {
      await gymRpc("archive_gym", { p_gym: id });
    },

    async setPlayerAdmin(id, admin) {
      const { data, error } = await sb.rpc("set_player_admin", { p_user: id, p_admin: admin });
      if (error) {
        if (/could not find the function/i.test(error.message))
          throw new Error("Admins aren't set up in the database yet. Run supabase/migrations/009_more_admins.sql.");
        throw new Error(error.message);
      }
      const code = (data as Row)?.code;
      if (!(data as Row)?.ok)
        throw new Error(
          code === "owner"
            ? "The club owner is always an admin."
            : code === "not_found"
              ? "That player doesn't exist."
              : "Only the club owner can change who's admin.",
        );
    },

    async setPlayerPaused(id, paused) {
      const { data, error } = await sb.rpc("set_player_paused", { p_user: id, p_paused: paused });
      if (error) {
        if (/could not find the function/i.test(error.message))
          throw new Error("Pausing isn't set up in the database yet. Run supabase/migrations/007_pause_players.sql.");
        throw new Error(error.message);
      }
      if (!(data as Row)?.ok)
        throw new Error((data as Row)?.code === "not_allowed" ? "Admins can't pause themselves or the club owner." : "Only an admin can pause a player.");
    },

    async setPlayerRequirement(id, requirement) {
      const { data, error } = await sb.rpc("set_player_requirement", { p_user: id, p_requirement: requirement });
      if (error) {
        if (/could not find the function/i.test(error.message))
          throw new Error("Per-player goals aren't set up in the database yet. Run supabase/migrations/005_player_goals.sql.");
        throw new Error(error.message);
      }
      const r = data as Row;
      if (!r?.ok) throw new Error(r?.code === "forbidden" ? "Only the club owner can change someone's goal." : "Pick a goal between 1 and 14.");
    },

    async adminCheckIn({ userId, gym, at, note }) {
      const where =
        "id" in gym
          ? { p_gym: gym.id }
          : { p_gym: null, p_gym_name: gym.name, p_latitude: gym.location?.latitude ?? null, p_longitude: gym.location?.longitude ?? null };
      const { data, error } = await sb.rpc("admin_check_in", { p_user: userId, p_at: at, p_note: note, ...where });
      if (error) {
        if (/could not find the function/i.test(error.message))
          throw new Error("Other gyms aren't switched on yet. The club owner needs to run the 012 SQL in Supabase.");
        throw new Error(error.message);
      }
      const r = data as Row;
      if (!r?.ok) throw new Error(ADMIN_CHECK_IN_ERRORS[r?.code] ?? "Couldn't add the check-in.");
    },

    async adminRemoveCheckIn(id) {
      const { data, error } = await sb.rpc("admin_remove_check_in", { p_check_in: id });
      if (error) throw new Error(error.message);
      const r = data as Row;
      if (!r?.ok) throw new Error(ADMIN_CHECK_IN_ERRORS[r?.code] ?? "Couldn't remove the check-in.");
    },

    async setPunishmentCheckoff(weekStart, userId, done) {
      const { data, error } = await sb.rpc("set_punishment_checkoff", { p_week_start: weekStart, p_user: userId, p_done: done });
      if (error) {
        if (/set_punishment_checkoff|schema cache|does not exist/i.test(error.message))
          throw new Error("Per-person punishments aren't switched on yet. The club owner needs to run the 011 SQL in Supabase.");
        throw new Error(error.message);
      }
      const r = data as Row;
      if (!r?.ok) throw new Error(PUNISHMENT_ERRORS[r?.code] ?? "Couldn't update that punishment.");
    },

    async updatePlayer(id, patch) {
      const { data, error } = await sb.from("users").update(patch).eq("id", id).select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error("You can only edit your own profile.");
    },

    async uploadPhoto(userId, photo) {
      // A new name every time, so phones never show a cached old photo.
      const path = `${userId}/${Date.now()}.jpg`;
      const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, photo, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
      if (error) {
        if (/bucket not found/i.test(error.message)) throw new Error("Photos aren't switched on yet. The club owner needs to run the profile photos SQL (010) in Supabase.");
        if (/row-level security|unauthorized|403/i.test(error.message)) throw new Error("You can only change your own photo.");
        throw new Error(`Couldn't upload the photo: ${error.message}`);
      }
      return sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
    },

    async removeOldPhotos(userId, keep) {
      try {
        const { data } = await sb.storage.from(PHOTO_BUCKET).list(userId);
        const old = (data ?? []).map((f) => `${userId}/${f.name}`).filter((p) => !keep || !keep.endsWith(`/${p}`));
        if (old.length) await sb.storage.from(PHOTO_BUCKET).remove(old);
      } catch {
        /* leftovers are harmless */
      }
    },

    subscribe(cb) {
      const channel = sb
        .channel("check-ins")
        .on("postgres_changes", { event: "*", schema: "public", table: "check_ins" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "punishments" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "punishment_checkoffs" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "gyms" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "challenge_logs" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "challenge_days" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "challenges" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "programs" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "program_days" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => cb())
        .on("postgres_changes", { event: "*", schema: "public", table: "message_reactions" }, () => cb())
        .subscribe();
      return () => {
        sb.removeChannel(channel);
      };
    },
  };
}
