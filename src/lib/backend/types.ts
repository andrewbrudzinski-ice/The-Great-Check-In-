import type { AppData, CheckInResult, Gym, Player, Settings } from "../types";

export type Session = { userId: string; email?: string };

/**
 * Everything the UI needs from a data source. Two implementations:
 * Supabase (production) and a localStorage demo used when no Supabase
 * credentials are configured.
 */
export interface Backend {
  mode: "supabase" | "demo";
  getSession(): Promise<Session | null>;
  /** Who's logged in on this phone, read straight from storage (no network, may be expired). */
  storedUserId(): string | null;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  /** `name` is the player's sign-in name (or, for older accounts, an email). */
  signIn(name: string, password: string): Promise<void>;
  signUp(input: { name: string; password: string; inviteCode: string }): Promise<{ needsConfirmation: boolean }>;
  signOut(): Promise<void>;
  /** Freeze any finished weeks into weekly_results. Idempotent. Resolves to how many weeks it closed. */
  finalizeWeeks(): Promise<number>;
  load(): Promise<AppData>;
  checkIn(fix: { latitude: number; longitude: number; accuracy: number | null }): Promise<CheckInResult>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  /** Add a gym. Admin-added gyms are approved; others start pending. */
  addGym(input: GymInput): Promise<Gym>;
  /** Vouch for a gym someone else added. */
  approveGym(id: string): Promise<void>;
  updateGym(id: string, input: GymInput): Promise<void>;
  archiveGym(id: string): Promise<void>;
  /** Admin: pause/unpause a player (paused weeks don't count). */
  setPlayerPaused(id: string, paused: boolean): Promise<void>;
  /** Admin: make a player an admin or take it away (the club always keeps one). */
  setPlayerAdmin(id: string, admin: boolean): Promise<void>;
  /** Admin: set one player's weekly goal (null = club default). */
  setPlayerRequirement(id: string, requirement: number | null): Promise<void>;
  /** Admin: check a player in who forgot (optionally backdated, max 14 days). */
  adminCheckIn(input: { userId: string; gymId: string; at: string; note: string }): Promise<void>;
  /** Admin: remove a manual check-in added by mistake. */
  adminRemoveCheckIn(id: string): Promise<void>;
  /** Log a set for yourself today (e.g. 25 pushups). */
  logChallenge(challengeId: string, amount: number): Promise<void>;
  /** Undo one of your own sets from today or yesterday. */
  deleteChallengeLog(id: string): Promise<void>;
  /** Create (no id) or edit a challenge. Any player can. */
  saveChallenge(input: ChallengeInput): Promise<void>;
  archiveChallenge(id: string): Promise<void>;
  /** Reorder the daily rotation (every active challenge id, in order). */
  /** Start your own 75 Hard / Soft (or shorter) run. */
  startProgram(input: ProgramInput): Promise<void>;
  /** Tick/untick a task on your run, for today or yesterday. */
  toggleProgramTask(programId: string, day: string, taskId: string, done: boolean): Promise<void>;
  /** Finish, quit, or record a failed run before restarting. */
  endProgram(programId: string, status: "completed" | "failed" | "quit"): Promise<void>;
  /** Club chat. */
  sendMessage(body: string): Promise<void>;
  /** Your own message (the admin can delete any). */
  deleteMessage(id: string): Promise<void>;
  toggleReaction(messageId: string, emoji: string): Promise<void>;
  /**
   * Tick off (or untick) one player's part of a week's group punishment: your
   * own, or anyone's for the club owner. The week is done once everyone who
   * played that week has ticked.
   */
  setPunishmentCheckoff(weekStart: string, userId: string, done: boolean): Promise<void>;
  updatePlayer(id: string, patch: Partial<Pick<Player, "name" | "avatar" | "color">>): Promise<void>;
  /** Store a profile photo (a small square JPEG) for a player; resolves to the link to save as their avatar. */
  uploadPhoto(userId: string, photo: Blob): Promise<string>;
  /** Best effort: delete a player's stored photos other than `keep`. */
  removeOldPhotos(userId: string, keep: string | null): Promise<void>;
  /** Notify when someone else checks in. */
  subscribe(cb: () => void): () => void;
}

export type GymInput = { name: string; latitude: number; longitude: number; radiusM: number };

export type ChallengeInput = { id?: string; name: string; emoji: string; dailyTarget: number; unit: string };

export type ProgramInput = {
  name: string;
  strict: boolean;
  lengthDays: number;
  tasks: { id: string; label: string; emoji: string }[];
  startTomorrow: boolean;
};
