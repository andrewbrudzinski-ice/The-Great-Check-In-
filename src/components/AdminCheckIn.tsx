"use client";

import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { formatDistance, getCurrentFix } from "@/lib/geo";
import { approvedGyms } from "@/lib/gyms";
import { useGame } from "@/lib/store";
import { formatDateTime } from "@/lib/week";
import { Avatar } from "./Avatar";
import { CheckIcon, CrosshairIcon } from "./Icons";

const field =
  "w-full rounded-xl border border-line bg-surface px-3.5 py-3 text-ink outline-none placeholder:text-muted/60 focus:border-volt/60";

/** The gym list's last option: type in a gym that isn't one of the club's. */
const ELSEWHERE = "elsewhere";

/** "2026-10-07T18:30" in the phone's local time, for <input type="datetime-local">. */
function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Owner-only: add a check-in by hand, for someone who forgot to tap the button or was at another gym. */
export function AdminCheckIn() {
  const { data, adminCheckIn, adminRemoveCheckIn } = useGame();
  const gyms = approvedGyms(data.gyms);
  const tz = data.settings.timezone;
  const [userId, setUserId] = useState<string | null>(null);
  const [gymId, setGymId] = useState<string>("");
  const [otherGym, setOtherGym] = useState("");
  const [spot, setSpot] = useState<Awaited<ReturnType<typeof getCurrentFix>> | null>(null);
  const [locating, setLocating] = useState(false);
  const [when, setWhen] = useState(() => toLocalInput(new Date()));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const player = data.players.find((p) => p.id === userId) ?? null;
  const elsewhere = gymId === ELSEWHERE;
  const gymName = elsewhere ? otherGym.trim() : gyms.find((g) => g.id === gymId)?.name;
  const name = (id: string | null) => data.players.find((p) => p.id === id)?.name ?? "someone";
  const manual = useMemo(() => data.checkIns.filter((c) => c.manual).slice(-8).reverse(), [data.checkIns]);

  // Default the gym to wherever that player usually goes.
  function pickPlayer(id: string) {
    setUserId(id);
    setDone(null);
    setError(null);
    const counts = new Map<string, number>();
    for (const c of data.checkIns) if (c.userId === id && c.gymId) counts.set(c.gymId, (counts.get(c.gymId) ?? 0) + 1);
    const usual = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).find((g) => gyms.some((x) => x.id === g));
    setGymId(usual ?? gyms[0]?.id ?? ELSEWHERE);
    setSpot(null); // a location is for one person's visit
  }

  async function locate() {
    setLocating(true);
    setError(null);
    try {
      setSpot(await getCurrentFix());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't get your location.");
    } finally {
      setLocating(false);
    }
  }

  async function submit() {
    if (!userId || !gymName || !when) return;
    setBusy(true);
    setError(null);
    try {
      const at = new Date(when).toISOString();
      const location = spot && { latitude: spot.latitude, longitude: spot.longitude };
      await adminCheckIn({ userId, gym: elsewhere ? { name: gymName, location } : { id: gymId }, at, note });
      setDone(`${name(userId)} is checked in at ${gymName} · ${formatDateTime(at, tz)}`);
      setNote("");
      setOtherGym("");
      setSpot(null);
      setUserId(null);
      setWhen(toLocalInput(new Date()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the check-in.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string, who: string) {
    if (!confirm(`Remove this manual check-in for ${who}?`)) return;
    try {
      await adminRemoveCheckIn(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove it.");
    }
  }

  const minWhen = toLocalInput(new Date(Date.now() - 14 * 86400000));
  const maxWhen = toLocalInput(new Date());

  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        Someone forgot to tap the button, or is at a gym that isn&apos;t on the club&apos;s list? Add it here. It shows up as{" "}
        <b className="text-ink-2">added by you</b>, not GPS-verified, so everyone can see it.
      </p>

      <p className="mb-2 text-xs font-semibold text-ink-2">Who&apos;s it for?</p>
      <div className="flex flex-wrap gap-2">
        {data.players.map((p) => (
          <button
            key={p.id}
            onClick={() => pickPlayer(p.id)}
            aria-pressed={userId === p.id}
            className={`flex items-center gap-2 rounded-full py-1 pr-3.5 pl-1 text-sm font-semibold transition-colors ${
              userId === p.id ? "bg-ink text-bg" : "bg-surface-2 text-ink-2"
            }`}
          >
            <Avatar player={p} size={28} />
            {p.name}
          </button>
        ))}
      </div>

      <AnimatePresence initial={false}>
        {player && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="space-y-3 pt-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-ink-2">Gym</span>
                <select className={field} value={gymId} onChange={(e) => setGymId(e.target.value)}>
                  {gyms.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                  <option value={ELSEWHERE}>Somewhere else…</option>
                </select>
              </label>
              {elsewhere && (
                <div className="space-y-2">
                  <input
                    className={field}
                    aria-label="Name of the gym"
                    placeholder="Name of the gym"
                    maxLength={60}
                    value={otherGym}
                    onChange={(e) => setOtherGym(e.target.value)}
                  />
                  {spot ? (
                    <p className="flex items-center gap-1.5 rounded-xl bg-surface-3 px-3.5 py-3 text-sm font-semibold">
                      <CheckIcon size={16} strokeWidth={2.6} className="text-volt" /> Location added
                      <span className="font-normal text-muted">±{formatDistance(spot.accuracy)}</span>
                      <button type="button" onClick={() => setSpot(null)} className="ml-auto text-xs text-muted hover:text-ink">
                        Remove
                      </button>
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={locate}
                      disabled={locating}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-surface-3 py-3 text-sm font-semibold"
                    >
                      <CrosshairIcon size={16} className={locating ? "animate-spin" : ""} />
                      {locating ? "Locating…" : "Add my location (optional)"}
                    </button>
                  )}
                  <p className="text-[11px] leading-relaxed text-muted">
                    Add your location if you&apos;re at the gym now, to put this check-in on the map. This gym is for this check-in only. It
                    won&apos;t join the club&apos;s list.
                  </p>
                </div>
              )}
              <label className="block">
                <span className="mb-1.5 flex justify-between text-xs font-semibold text-ink-2">
                  When
                  <button type="button" onClick={() => setWhen(toLocalInput(new Date()))} className="font-normal text-muted underline-offset-2 hover:underline">
                    Now
                  </button>
                </span>
                <input type="datetime-local" className={field} value={when} min={minWhen} max={maxWhen} onChange={(e) => setWhen(e.target.value)} />
              </label>
              <input className={field} placeholder="Note (optional), e.g. phone died" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} />
              <button
                onClick={submit}
                disabled={busy || locating || !gymName || !when}
                className="w-full rounded-2xl bg-volt py-3.5 font-display text-base font-black text-volt-ink disabled:bg-surface-3 disabled:text-muted"
              >
                {busy ? "Checking in…" : `Check ${player.name} in`}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {error && <p className="mt-3 text-sm text-problem">{error}</p>}
      {done && (
        <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 flex items-center gap-1.5 text-sm text-safe">
          <CheckIcon size={16} strokeWidth={2.6} /> {done}
        </motion.p>
      )}

      {manual.length > 0 && (
        <div className="mt-6">
          <p className="mb-1 text-xs font-semibold text-ink-2">Recent manual check-ins</p>
          <ul className="divide-y divide-line">
            {manual.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <b className="font-semibold">{name(c.userId)}</b>
                  <span className="text-muted"> · {c.gymName}</span>
                  <span className="block truncate text-xs text-muted">
                    {formatDateTime(c.checkedInAt, tz)} · added by {name(c.addedBy)}
                    {c.note && ` · “${c.note}”`}
                  </span>
                </span>
                <button onClick={() => remove(c.id, name(c.userId))} className="shrink-0 text-xs font-semibold text-muted hover:text-problem">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
