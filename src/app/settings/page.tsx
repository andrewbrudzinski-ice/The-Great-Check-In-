"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { AdminCheckIn } from "@/components/AdminCheckIn";
import { Avatar } from "@/components/Avatar";
import { InstallRow } from "@/components/InstallApp";
import { PhotoPicker } from "@/components/PhotoPicker";
import { ChevronLeft } from "@/components/Icons";
import { SectionTitle } from "@/components/ui";
import { resetDemo } from "@/lib/backend/demo";
import { AVATAR_CHOICES, PLAYER_COLORS } from "@/lib/config";
import { approvedGyms } from "@/lib/gyms";
import { handleFromEmail } from "@/lib/login-name";
import { isPhoto } from "@/lib/photo";
import { useGame } from "@/lib/store";
import type { Player, Settings } from "@/lib/types";
import { isValidTimezone } from "@/lib/week";


const field =
  "w-full rounded-xl border border-line bg-surface px-3.5 py-3 text-ink outline-none placeholder:text-muted/60 focus:border-volt/60 disabled:opacity-60";

export default function SettingsPage() {
  const { data, me, mode, signOut, session } = useGame();
  const signInName = handleFromEmail(session?.email);
  const isOwner = !!me?.isOwner;
  const isAdmin = !!me?.isAdmin;
  const players = data.players;
  const pendingCount = data.gyms.filter((g) => !g.archived && g.status === "pending").length;

  return (
    <div>
      <Link href="/" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft size={16} /> Back
      </Link>
      <header className="mb-8">
        <p className="eyebrow mb-1.5">{isOwner ? "Club owner" : isAdmin ? "Club admin" : "Club"}</p>
        <h1 className="font-big text-[clamp(44px,15vw,60px)] leading-[0.86]">Settings</h1>
        {!isOwner && (
          <p className="mt-2 text-sm text-muted">
            {isAdmin
              ? "You're an admin: you can approve gyms, pause other players and tidy the chat. Club rules belong to the owner."
              : "You can edit your own profile. Club rules belong to the club owner."}
          </p>
        )}
      </header>

      <section className="mb-10">
        <SectionTitle>This phone</SectionTitle>
        {signInName && (
          <p className="mb-3 text-sm text-muted">
            You sign in as <b className="text-ink">{signInName}</b>
            <span className="text-xs"> (changing your display name below doesn&apos;t change this)</span>
          </p>
        )}
        <InstallRow />
      </section>

      {isOwner && (
        <section className="mb-10">
          <SectionTitle>Check someone in</SectionTitle>
          <AdminCheckIn />
        </section>
      )}

      <section>
        <SectionTitle>Players</SectionTitle>
        <div className="space-y-3">
          {players.map((p) => (
            <PlayerEditor
              key={p.id}
              player={p}
              canEdit={isOwner || p.id === me?.id}
              isOwner={isOwner}
              canPause={isOwner || (isAdmin && p.id !== me?.id && !p.isOwner)}
              clubGoal={data.settings.weeklyRequirement}
            />
          ))}
        </div>
      </section>

      <section className="mt-10">
        <SectionTitle>Daily challenges</SectionTitle>
        <Link href="/challenges" className="flex items-center justify-between rounded-2xl border border-line bg-surface/50 px-4 py-3.5 hover:border-line-strong">
          <span>
            <span className="font-semibold">
              {data.challenges.filter((c) => !c.archived).map((c) => `${c.emoji} ${c.name}`).join(" · ") || "None yet"}
            </span>
            <span className="block text-xs text-muted">Add one, change the target or unit, or retire it.</span>
          </span>
          <span className="text-sm text-muted">Manage →</span>
        </Link>
      </section>

      <section className="mt-10">
        <SectionTitle>Gyms</SectionTitle>
        <Link href="/gyms" className="flex items-center justify-between rounded-2xl border border-line bg-surface/50 px-4 py-3.5 hover:border-line-strong">
          <span>
            <span className="font-semibold">{approvedGyms(data.gyms).length} approved</span>
            {pendingCount > 0 && <span className="text-one"> · {pendingCount} waiting for approval</span>}
            <span className="block text-xs text-muted">Check-ins count at any of them. Anyone can add one.</span>
          </span>
          <span className="text-sm text-muted">Manage →</span>
        </Link>
      </section>
      <RulesSection settings={data.settings} disabled={!isOwner} />
      <AppSection settings={data.settings} disabled={!isOwner} />

      <section className="mt-12 space-y-2">
        {mode === "demo" && (
          <button
            onClick={() => {
              if (confirm("Wipe demo data and reseed?")) {
                resetDemo();
                location.href = "/";
              }
            }}
            className="w-full rounded-2xl border border-line py-3 text-sm font-semibold text-muted hover:text-ink"
          >
            Reset demo data
          </button>
        )}
        <button onClick={signOut} className="w-full rounded-2xl border border-line py-3 text-sm font-semibold text-muted hover:text-ink">
          Sign out
        </button>
      </section>
    </div>
  );
}

function useSaver() {
  const [state, setState] = useState<"idle" | "saving" | "saved" | { error: string }>("idle");
  useEffect(() => {
    if (state !== "saved") return;
    const t = setTimeout(() => setState("idle"), 1800);
    return () => clearTimeout(t);
  }, [state]);
  const run = async (fn: () => Promise<void>) => {
    setState("saving");
    try {
      await fn();
      setState("saved");
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : "Couldn't save." });
    }
  };
  return { state, run };
}

function SaveRow({ state, disabled, onSave }: { state: ReturnType<typeof useSaver>["state"]; disabled?: boolean; onSave: () => void }) {
  return (
    <div className="mt-4 flex items-center justify-end gap-3">
      {typeof state === "object" && <span className="flex-1 text-xs text-problem">{state.error}</span>}
      {state === "saved" && <span className="text-xs font-semibold text-safe">Saved ✓</span>}
      <button
        onClick={onSave}
        disabled={disabled || state === "saving"}
        className="rounded-full bg-volt px-5 py-2 font-display text-sm font-bold text-volt-ink disabled:bg-surface-3 disabled:text-muted"
      >
        {state === "saving" ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

function Label({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <span className="mb-1.5 flex items-baseline justify-between text-xs font-semibold text-ink-2">
      {children}
      {hint && <span className="font-normal text-muted">{hint}</span>}
    </span>
  );
}

function PlayerEditor({
  player,
  canEdit,
  isOwner,
  canPause,
  clubGoal,
}: {
  player: Player;
  canEdit: boolean;
  /** The viewer is the club owner. */
  isOwner: boolean;
  canPause: boolean;
  clubGoal: number;
}) {
  const { updatePlayer } = useGame();
  const [name, setName] = useState(player.name);
  const [avatar, setAvatar] = useState(player.avatar);
  const [color, setColor] = useState(player.color);
  // A new photo picked on this phone, not saved yet (uploaded when you tap Save).
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [open, setOpen] = useState(false);
  const { state, run } = useSaver();
  const dirty = !!photo || name !== player.name || avatar !== player.avatar || color !== player.color;
  const shown = photo?.url ?? avatar;
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  return (
    <div className="rounded-2xl border border-line bg-surface/50">
      <button className="flex w-full items-center gap-3 p-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Avatar player={{ name, avatar: shown, color }} size={40} />
        <span className="flex-1 font-display text-lg font-extrabold">{name || "—"}</span>
        {player.weeklyRequirement != null && player.weeklyRequirement !== clubGoal && (
          <span className="rounded bg-volt/10 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-volt">GOAL {player.weeklyRequirement}/WK</span>
        )}
        {player.paused && <span className="rounded-[4px] bg-surface-3 px-1.5 py-[2px] font-mono text-[9.5px] tracking-[0.06em] text-muted uppercase">Paused</span>}
        {player.isOwner ? (
          <span className="rounded bg-volt/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-volt">OWNER</span>
        ) : (
          player.isAdmin && <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-muted">ADMIN</span>
        )}
        <span className="text-xs text-muted">{canEdit || canPause ? (open ? "Close" : "Edit") : ""}</span>
      </button>
      {open && isOwner && !player.isOwner && <AdminToggle player={player} />}
      {open && canPause && <PauseToggle player={player} />}
      {open && isOwner && <WeeklyGoal player={player} clubGoal={clubGoal} />}
      {open && canEdit && (
        <div className="border-t border-line p-3">
          <label className="block">
            <Label>Name</Label>
            <input className={field} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="mt-4">
            <Label>Avatar</Label>
            <div className="mb-3 flex items-center gap-3">
              <Avatar player={{ name, avatar: shown, color }} size={56} />
              <div className="flex flex-wrap items-center gap-2">
                <PhotoPicker
                  label={isPhoto(shown) ? "Change photo" : "Upload photo"}
                  onPick={(p) => setPhoto(p)}
                />
                {isPhoto(shown) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhoto(null);
                      setAvatar(AVATAR_CHOICES[0]);
                    }}
                    className="h-10 rounded-full px-3 text-sm font-medium text-muted hover:text-ink"
                  >
                    Remove photo
                  </button>
                )}
              </div>
            </div>
            <span className="mb-1.5 block text-xs text-muted">Or pick an emoji</span>
            <div className="grid grid-cols-8 gap-1.5">
              {AVATAR_CHOICES.map((a) => (
                <button
                  key={a}
                  onClick={() => {
                    setPhoto(null);
                    setAvatar(a);
                  }}
                  className={`grid aspect-square place-items-center rounded-xl text-xl ${!photo && avatar === a ? "bg-surface-3 ring-1 ring-volt" : "bg-surface-2"}`}
                  aria-label={`Avatar ${a}`}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4">
            <Label>Color</Label>
            <div className="flex gap-2">
              {PLAYER_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                  className="h-8 w-8 rounded-full"
                  style={{ background: c, boxShadow: color === c ? `0 0 0 2px var(--color-surface), 0 0 0 4px ${c}` : undefined }}
                />
              ))}
            </div>
          </div>
          <SaveRow
            state={state}
            disabled={!dirty || !name.trim()}
            onSave={() =>
              run(async () => {
                // Show exactly what was saved (for a new photo, its stored link).
                setAvatar(await updatePlayer(player.id, { name: name.trim(), avatar, color }, photo?.blob));
                setPhoto(null);
              })
            }
          />
        </div>
      )}
    </div>
  );
}

/** Owner-only: give someone the admin helper powers, or take them away. */
function AdminToggle({ player }: { player: Player }) {
  const { setPlayerAdmin } = useGame();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = player.isAdmin;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await setPlayerAdmin(player.id, !on);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-line p-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{on ? `${player.name} is an admin` : `Make ${player.name} an admin`}</p>
          <p className="text-xs text-muted">
            Admins get their own gyms approved instantly, approve others&apos; gyms, pause other players and can delete chat messages. Club rules,
            goals, check-ins and admins stay with you.
          </p>
        </div>
        <button
          role="switch"
          aria-checked={on}
          aria-label={`Admin: ${player.name}`}
          onClick={toggle}
          disabled={busy}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-volt" : "bg-surface-3"}`}
        >
          <span className={`absolute top-0.5 left-0 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[22px]" : "translate-x-0.5"}`} />
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-problem">{error}</p>}
    </div>
  );
}

/** Admins (not on themselves or the owner) and the owner: pause a player without removing them. */
function PauseToggle({ player }: { player: Player }) {
  const { setPlayerPaused } = useGame();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = player.paused;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await setPlayerPaused(player.id, !on);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-line p-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Pause {player.name}</p>
          <p className="text-xs text-muted">
            {on
              ? "Paused: their weeks don't count toward the punishment and their streak is frozen."
              : "Injured, travelling, taking a break? Their weeks won't count until you unpause them."}
          </p>
        </div>
        <button
          role="switch"
          aria-checked={on}
          aria-label={`Pause ${player.name}`}
          onClick={toggle}
          disabled={busy}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-one" : "bg-surface-3"}`}
        >
          <span className={`absolute top-0.5 left-0 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[22px]" : "translate-x-0.5"}`} />
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-problem">{error}</p>}
    </div>
  );
}

/** Owner-only: a personal weekly check-in goal, e.g. 3 instead of the club's 5. */
function WeeklyGoal({ player, clubGoal }: { player: Player; clubGoal: number }) {
  const { setPlayerRequirement } = useGame();
  const [custom, setCustom] = useState(player.weeklyRequirement != null);
  const [goal, setGoal] = useState(player.weeklyRequirement ?? clubGoal);
  const { state, run } = useSaver();
  const current = player.weeklyRequirement;
  const next = custom ? goal : null;
  const dirty = next !== current;

  return (
    <div className="border-t border-line p-3">
      <Label hint="owner only">Weekly check-in goal</Label>
      <div className="flex gap-2">
        <button
          onClick={() => setCustom(false)}
          className={`flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold ${!custom ? "bg-ink text-bg" : "bg-surface-2 text-ink-2"}`}
        >
          Club default ({clubGoal})
        </button>
        <button
          onClick={() => setCustom(true)}
          className={`flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold ${custom ? "bg-ink text-bg" : "bg-surface-2 text-ink-2"}`}
        >
          Custom
        </button>
      </div>
      {custom && (
        <div className="mt-3">
          <Stepper value={goal} min={1} max={14} onChange={setGoal} />
        </div>
      )}
      <p className="mt-2 text-xs text-muted">
        {custom ? `${player.name} needs ${goal} check-in${goal === 1 ? "" : "s"} a week.` : `${player.name} uses the club goal of ${clubGoal}.`} Applies
        from this week; finished weeks keep their old goal.
      </p>
      <SaveRow state={state} disabled={!dirty} onSave={() => run(() => setPlayerRequirement(player.id, next))} />
    </div>
  );
}

function RulesSection({ settings, disabled }: { settings: Settings; disabled: boolean }) {
  const { updateSettings } = useGame();
  const [req, setReq] = useState(settings.weeklyRequirement);
  const [cooldown, setCooldown] = useState(settings.cooldownHours);
  const [punishment, setPunishment] = useState(settings.punishment);
  const [tz, setTz] = useState(settings.timezone);
  const { state, run } = useSaver();
  const tzOk = isValidTimezone(tz);

  return (
    <section className="mt-10">
      <SectionTitle>Rules &amp; punishment</SectionTitle>
      <div className="space-y-4">
        <label className="block">
          <Label hint="the whole group does it if anyone misses">Group punishment</Label>
          <textarea
            className={`${field} min-h-[80px] resize-none font-display text-lg font-bold`}
            value={punishment}
            onChange={(e) => setPunishment(e.target.value)}
            disabled={disabled}
            maxLength={140}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Check-ins per week (default)</Label>
            <Stepper value={req} min={1} max={14} onChange={setReq} disabled={disabled} />
          </div>
          <div>
            <Label>Cooldown (hours)</Label>
            <Stepper value={cooldown} min={1} max={24} onChange={setCooldown} disabled={disabled} />
          </div>
        </div>
        <label className="block">
          <Label hint="weeks run Mon → Sun here">Timezone</Label>
          <input className={field} value={tz} onChange={(e) => setTz(e.target.value)} disabled={disabled} placeholder="America/New_York" list="tz-list" />
          <datalist id="tz-list">
            {["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Australia/Sydney"].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          {!tzOk && <span className="mt-1 block text-xs text-problem">Not a valid IANA timezone.</span>}
        </label>
        <p className="text-[11px] leading-relaxed text-muted">
          Changes apply to the current week. Finished weeks keep the rules and punishment they were played under.
        </p>
      </div>
      {!disabled && (
        <SaveRow
          state={state}
          disabled={!tzOk || !punishment.trim()}
          onSave={() => run(() => updateSettings({ weeklyRequirement: req, cooldownHours: cooldown, punishment: punishment.trim(), timezone: tz }))}
        />
      )}
    </section>
  );
}

function AppSection({ settings, disabled }: { settings: Settings; disabled: boolean }) {
  const { updateSettings } = useGame();
  const [title, setTitle] = useState(settings.appTitle);
  const [subtitle, setSubtitle] = useState(settings.appSubtitle);
  const { state, run } = useSaver();
  return (
    <section className="mt-10">
      <SectionTitle>App</SectionTitle>
      <div className="space-y-4">
        <label className="block">
          <Label>Title</Label>
          <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} disabled={disabled} maxLength={40} />
        </label>
        <label className="block">
          <Label>Subtitle</Label>
          <input className={field} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} disabled={disabled} maxLength={80} />
        </label>
      </div>
      {!disabled && (
        <SaveRow state={state} disabled={!title.trim()} onSave={() => run(() => updateSettings({ appTitle: title.trim(), appSubtitle: subtitle.trim() }))} />
      )}
    </section>
  );
}

function Stepper({ value, min, max, onChange, disabled }: { value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean }) {
  const btn = "grid h-11 w-11 place-items-center rounded-xl bg-surface-2 text-lg font-bold disabled:opacity-40";
  return (
    <div className="flex items-center gap-2">
      <button className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={disabled || value <= min} aria-label="Decrease">
        −
      </button>
      <span className="font-display tabular flex-1 text-center text-2xl font-black">{value}</span>
      <button className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={disabled || value >= max} aria-label="Increase">
        +
      </button>
    </div>
  );
}
