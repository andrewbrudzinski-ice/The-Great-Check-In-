"use client";

import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { GameState } from "@/lib/game";
import { joinNames } from "@/lib/trash";
import type { AppData, Player } from "@/lib/types";
import { DAY_LONG, formatTime, localDate, MONTHS_LONG, shortDate, weekRangeLabel } from "@/lib/week";
import { clockLabel, computeWrapped, type Award, type ChallengeTotal, type GroupYear, type PersonYear, type Wrapped as WrappedData } from "@/lib/wrapped";
import { Avatar } from "./Avatar";
import { Confetti } from "./Confetti";
import { XIcon } from "./Icons";
import { Mark } from "./Mark";

// Each slide is a full-bleed colour from the app's own palette.
const TONES = {
  dark: { background: "#0f1114", color: "#f4f5f6" },
  volt: { background: "#c8ff3d", color: "#0b0f02" },
  paper: { background: "#f4f5f6", color: "#0f1114" },
  ember: { background: "#ffb26b", color: "#1c0d00" },
};
type Tone = keyof typeof TONES;
/** `seconds` = how long before it moves on by itself (null: it waits for you). */
type Slide = { key: string; tone: Tone; seconds: number | null; label: string; body: ReactNode };

const SOFT = [0.2, 0.8, 0.2, 1] as const;
/** Slides glide in for about this long; what's on them starts after. */
const ARRIVE = 0.32;

const n = (count: number, word: string, many = `${word}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? word : many}`;
const ordinal = (i: number) => `${i}${i % 10 === 1 && i % 100 !== 11 ? "st" : i % 10 === 2 && i % 100 !== 12 ? "nd" : i % 10 === 3 && i % 100 !== 13 ? "rd" : "th"}`;

const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : n(count, "time"));

/** Rough width of a number in the big condensed type, in ems. */
const numberWidth = (v: number) => [...v.toLocaleString("en-US")].reduce((w, ch) => w + (ch === "," ? 0.26 : 0.51), 0);
/** The size of a headline's longest word, in ems. */
const wordWidth = (text: string) => Math.max(...text.split(/\s+/).map((w) => w.length)) * 0.54;
/** The biggest font size (up to `wide` and `tall`, in % of the slide) at which something `ems` wide still fits in `room`. */
const fit = (ems: number, wide: number, tall: number, room = 84) => `min(${Math.min(wide, room / ems).toFixed(1)}cqw, ${tall}cqh)`;

/** Hidden on the shortest phones, where there's no room for the extras. */
const TALL_ONLY = "[@container_(max-height:620px)]:hidden";

/**
 * The Great Check In Wrapped: your year as a full-screen story, then the
 * group's. It moves on by itself; tap the right side for the next slide, the
 * left for the last one, hold to pause. With Reduce Motion nothing moves until
 * you tap.
 */
export default function Wrapped({ open, onClose, data, game, me }: { open: boolean; onClose: () => void; data: AppData; game: GameState; me: Player }) {
  return <AnimatePresence>{open && <Story key="wrapped" onClose={onClose} data={data} game={game} me={me} />}</AnimatePresence>;
}

function Story({ onClose, data, game, me }: { onClose: () => void; data: AppData; game: GameState; me: Player }) {
  const reduce = !!useReducedMotion();
  // `game` is rebuilt every time the clock ticks; finished weeks only change with the data or the week.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wrapped = useMemo(() => computeWrapped(data, game.history, me.id), [data, game.weekStart, me.id]);
  const root = useRef<HTMLDivElement>(null);
  // `seq` goes up with every move, so each slide coming in lands on top of the one before.
  const [{ at, dir, seq }, setPos] = useState({ at: 0, dir: 1, seq: 0 });
  const [held, setHeld] = useState(false);
  const [paused, setPaused] = useState(false);

  const slides = useMemo(() => (wrapped ? buildSlides(wrapped, data.settings.timezone, data.settings.appTitle) : []), [wrapped, data.settings.timezone, data.settings.appTitle]);
  const last = slides.length - 1;
  const go = useCallback((to: number) => setPos((p) => (to < 0 || to > last || to === p.at ? p : { at: to, dir: to > p.at ? 1 : -1, seq: p.seq + 1 })), [last]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    root.current?.focus();
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(at + 1);
      else if (e.key === "ArrowLeft") go(at - 1);
      else if (e.key === "Tab" && root.current) {
        // Keep Tab inside the story.
        const stops = [...root.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
        const first = stops[0];
        const end = stops[stops.length - 1];
        const on = document.activeElement;
        // "Outside" happens when the button in focus just went away (Watch again, or Previous on slide 1).
        const outside = !root.current.contains(on);
        if (outside || (e.shiftKey ? on === first || on === root.current : on === end)) {
          e.preventDefault();
          (e.shiftKey ? end : first)?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [at, go, onClose]);

  // A long press pauses; letting go carries on, and doesn't count as a tap.
  const downAt = useRef(0);
  const hold = {
    onPointerDown: () => {
      downAt.current = performance.now();
      setHeld(true);
    },
    onPointerUp: () => setHeld(false),
    onPointerCancel: () => setHeld(false),
    onPointerLeave: () => setHeld(false),
  };
  const tap = (to: number) => (e: React.MouseEvent) => {
    const long = e.detail > 0 && performance.now() - downAt.current > 350;
    if (!long) go(to);
  };

  const slide = slides[at];
  if (!slide) return null;
  const timed = !reduce && slide.seconds !== null;

  return (
    <motion.div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`${data.settings.appTitle} Wrapped`}
      className="fixed inset-0 z-[65] flex touch-none items-center justify-center bg-[#050506] pt-[var(--safe-top)] pb-[max(var(--safe-bottom),8px)] outline-none select-none [-webkit-touch-callout:none]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="relative h-full w-full max-w-[460px] overflow-hidden rounded-[26px] [container-type:size] lg:h-[min(100%,860px)]">
        <div aria-live="polite">
          <AnimatePresence initial={false} custom={dir}>
            <motion.section
              key={seq}
              custom={dir}
              variants={{
                enter: (d: number) => ({ y: d > 0 ? "100%" : "-100%" }),
                center: { y: 0 },
                exit: (d: number) => ({ y: d > 0 ? "-18%" : "18%" }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.46, ease: [0.3, 0.8, 0.2, 1] }}
              className="absolute inset-0 flex flex-col overflow-hidden px-[7cqw] pt-[37px] pb-[clamp(18px,4cqh,34px)]"
              style={{ ...TONES[slide.tone], zIndex: seq }}
              aria-roledescription="slide"
              aria-label={`${at + 1} of ${slides.length}: ${slide.label}`}
            >
              {slide.body}
            </motion.section>
          </AnimatePresence>
        </div>

        {/* Tap zones: left goes back, right goes on. */}
        <div className="absolute inset-0 flex" style={{ zIndex: seq + 1 }}>
          <button {...hold} onClick={tap(at - 1)} disabled={at === 0} aria-label="Previous slide" className="w-[32%] focus-visible:-outline-offset-4" />
          <button {...hold} onClick={tap(at + 1)} disabled={at === last} aria-label="Next slide" className="flex-1 focus-visible:-outline-offset-4" />
        </div>

        <div className="pointer-events-none absolute inset-x-0 top-0 px-4 pt-3.5 transition-colors delay-200 duration-150" style={{ zIndex: seq + 2, color: TONES[slide.tone].color }}>
          <div className="flex gap-1" aria-hidden>
            {slides.map((s, i) => (
              <span key={s.key} className="relative h-[3px] flex-1 overflow-hidden rounded-full">
                <span className="absolute inset-0 bg-current opacity-25" />
                {(i < at || (i === at && !timed)) && <span className="absolute inset-0 bg-current" />}
                {i === at && timed && (
                  <span
                    key={seq}
                    className="wrapped-bar absolute inset-0 bg-current"
                    style={{ animationDuration: `${slide.seconds}s`, animationPlayState: held || paused ? "paused" : "running" }}
                    onAnimationEnd={() => go(at + 1)}
                  />
                )}
              </span>
            ))}
          </div>
          <div className="mt-1.5 flex justify-end">
            <span className="pointer-events-auto -mr-2 flex">
              {timed && (
                <button onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play" : "Pause"} className="grid h-10 w-10 place-items-center">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
                    {paused ? <path d="M4 2.2v11.6a.6.6 0 0 0 .9.5l9-5.8a.6.6 0 0 0 0-1l-9-5.8a.6.6 0 0 0-.9.5z" /> : <path d="M3.5 2h3v12h-3zM9.5 2h3v12h-3z" />}
                  </svg>
                </button>
              )}
              <button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center">
                <XIcon size={20} strokeWidth={2.2} />
              </button>
            </span>
          </div>
        </div>

        {at === last && (
          <motion.div
            className="absolute inset-x-[7cqw] bottom-[clamp(18px,4cqh,34px)] flex gap-2.5"
            style={{ zIndex: seq + 2 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: ARRIVE + 0.5, duration: 0.3 }}
          >
            <button onClick={() => go(0)} className="pressable h-[52px] flex-1 rounded-2xl bg-surface-3 font-display text-[15px] font-extrabold text-ink">
              Watch again
            </button>
            <button onClick={onClose} className="pressable h-[52px] flex-[1.4] rounded-2xl bg-volt font-display text-[15px] font-extrabold text-volt-ink">
              Bring on {wrapped!.year + 1}
            </button>
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

// ---- The slides -------------------------------------------------------------

function buildSlides({ year, me, group }: WrappedData, tz: string, title: string): Slide[] {
  const went = me.days.length > 0;
  const out: (Slide | false)[] = [
    { key: "intro", tone: "dark", seconds: 5, label: "Your year", body: <Intro me={me} year={year} title={title} /> },
    { key: "days", tone: "volt", seconds: 9, label: "Days you showed up", body: <Days me={me} year={year} /> },
    went && { key: "when", tone: "dark", seconds: 8, label: "When you go", body: <When me={me} tz={tz} /> },
    went && { key: "where", tone: "paper", seconds: 8, label: "Where you go", body: <Where me={me} /> },
    went && { key: "streaks", tone: "ember", seconds: 8, label: "Streaks and records", body: <Streaks me={me} /> },
    (me.challenges.length > 0 || !!me.hard) && { key: "extra", tone: "dark", seconds: 8, label: "Extra credit", body: <Extra me={me} /> },
    !!group && { key: "group", tone: "volt", seconds: 10, label: "The group's year", body: <Group group={group} /> },
    !!group && { key: "table", tone: "dark", seconds: 9, label: "The final table", body: <Table group={group} me={me} /> },
    !!group && group.awards.length > 1 && { key: "awards", tone: "paper", seconds: 11, label: "Awards", body: <Awards awards={group.awards} me={me} /> },
    { key: "end", tone: "dark", seconds: null, label: "Your year on one card", body: <Summary me={me} group={group} year={year} /> },
  ];
  return out.filter((s): s is Slide => !!s);
}

/** Fades and rises into place, `after` seconds from when the slide lands. */
function In({ after = 0, className, style, children }: { after?: number; className?: string; style?: CSSProperties; children: ReactNode }) {
  const calm = useReducedMotion(); // everything at once, no waiting for its turn
  return (
    <motion.div className={className} style={style} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: calm ? 0 : ARRIVE + after, duration: 0.5, ease: SOFT }}>
      {children}
    </motion.div>
  );
}

/** The slide's label, on the same line as pause and close. */
const Eyebrow = ({ children }: { children: ReactNode }) => <p className="mb-2 pr-24 font-mono text-[12px] font-medium tracking-[0.06em] uppercase opacity-75">{children}</p>;

/** Counts up to the number. The full number holds the space, so nothing beside it moves. */
function CountUp({ to, after = 0 }: { to: number; after?: number }) {
  const reduce = useReducedMotion();
  const value = useMotionValue(reduce ? to : 0);
  const text = useTransform(value, (v) => Math.round(v).toLocaleString("en-US"));
  useEffect(() => {
    if (reduce) return;
    const run = animate(value, to, { delay: ARRIVE + after, duration: 1.1, ease: SOFT });
    return () => run.stop();
  }, [reduce, value, to, after]);
  return (
    <span className="inline-grid">
      <span className="invisible col-start-1 row-start-1">{to.toLocaleString("en-US")}</span>
      <motion.span className="col-start-1 row-start-1">{text}</motion.span>
    </span>
  );
}

/** Avatars are tinted see-through discs made for the dark screen; on a light slide they need a dark one behind. */
function Face({ player, size, gap }: { player: Player; size: number; gap?: string }) {
  return (
    <span className="relative inline-grid shrink-0 rounded-full bg-[#15181c]" style={{ width: size, height: size, boxShadow: gap && `0 0 0 2.5px ${gap}` }}>
      <Avatar player={player} size={size} />
    </span>
  );
}

function Intro({ me, year, title }: { me: PersonYear; year: number; title: string }) {
  const joined = me.from > `${year}-01-01`;
  return (
    <>
      <div aria-hidden className="absolute inset-x-[-20cqw] top-[4cqh] flex -rotate-6 flex-col gap-[1cqh]">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className={`wrapped-slide-${row % 2 ? "right" : "left"} font-big flex w-max gap-[4cqw] text-[min(38cqw,21cqh)] leading-[0.8]`}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span key={i} className={row === 1 ? "text-volt" : row === 2 ? "text-ember" : "text-surface-3"}>
                {year}
              </span>
            ))}
          </div>
        ))}
      </div>
      <div className="relative mt-auto">
        <div aria-hidden className="absolute inset-x-[-7cqw] -top-[14cqh] -bottom-10 bg-[linear-gradient(180deg,transparent,rgb(15_17_20/0.92)_20cqh,#0f1114_26cqh)]" />
        <In after={0.1} className="relative">
          <Face player={me.player} size={64} gap={me.player.color} />
        </In>
        <In after={0.25} className="relative mt-5">
          <p className="text-[15px] text-ink-2">{title} Wrapped</p>
          <h2 className="font-big mt-2 leading-[0.88] text-balance" style={{ fontSize: fit(wordWidth(`${me.player.name},`), 17, me.player.name.length > 14 ? 9 : 11) }}>
            {me.player.name}, this was your year.
          </h2>
        </In>
        <In after={0.5} className="relative mt-4 text-[15px] text-ink-2">
          {joined ? `Since you joined on ${shortDate(me.from)}, anyway.` : "All of it. No hiding."}
        </In>
      </div>
    </>
  );
}

/** "50/67", the first number huge. `children` is how that first number is drawn. */
function OutOf({ days, possible, wide, tall, room, className = "", children }: { days: number; possible: number; wide: number; tall: number; room?: number; className?: string; children: ReactNode }) {
  const small = 0.37;
  return (
    <p aria-hidden className={`font-big flex items-end leading-[0.8] ${className}`} style={{ fontSize: fit(numberWidth(days) + small * (numberWidth(possible) + 0.75), wide, tall, room) }}>
      <span>{children}</span>
      <span className="pb-[0.04em] pl-[0.08em] leading-[0.8] opacity-60" style={{ fontSize: `${small}em`, letterSpacing: "-0.02em" }}>
        /{possible}
      </span>
    </p>
  );
}

function daysLine(me: PersonYear): string {
  const share = me.days.length / me.possible;
  if (!me.days.length) return "Zero. The good news: next year can only go up.";
  if (share >= 0.86) return "Do you have a bed there?";
  if (share >= 5 / 7) return "That's five days a week or better. Show-off.";
  if (share > 0.5) return "More days in than out. Respect.";
  if (share >= 0.3) return "Solid. The couch still had the edge.";
  return "The couch had a great year.";
}

function Days({ me, year }: { me: PersonYear; year: number }) {
  const reduce = useReducedMotion();
  const went = new Set(me.days);
  const all = Array.from({ length: me.possible }, (_, i) => new Date(Date.parse(me.from) + i * 86400000).toISOString().slice(0, 10));
  // Enough columns for every day of the stretch to fit the space, from a couple of weeks to a full year.
  const cols = Math.max(7, Math.ceil(Math.sqrt(me.possible * 1.5)));
  const joined = me.from > `${year}-01-01`;
  return (
    <>
      <In>
        <Eyebrow>Days you showed up</Eyebrow>
      </In>
      <In after={0.1}>
        <p className="sr-only">
          You checked in on {me.days.length} of {n(me.possible, "possible day")}.
        </p>
        <OutOf days={me.days.length} possible={me.possible} wide={46} tall={26} className="mt-[1.5cqh]">
          <CountUp to={me.days.length} after={0.15} />
        </OutOf>
        <p className="mt-[2cqh] text-[16px] font-semibold">
          possible days {joined ? `since you joined on ${shortDate(me.from)}` : `in ${year}`}
        </p>
      </In>

      <In after={0.3} className="my-auto py-[2cqh]">
        <div aria-hidden className="mx-auto grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, maxWidth: `min(100%, calc(34cqh * ${cols / Math.ceil(me.possible / cols)}))` }}>
          {all.map((d, i) => (
            <span key={d} className="relative aspect-square rounded-[22%] shadow-[inset_0_0_0_1.5px_rgb(11_15_2/0.28)]">
              {went.has(d) && (
                <span className="wrapped-pop absolute inset-0 rounded-[22%] bg-volt-ink" style={{ animationDelay: reduce ? "0s" : `${0.7 + (i / all.length) * 1.2}s` }} />
              )}
            </span>
          ))}
        </div>
        <div aria-hidden className="mt-2.5 flex justify-between font-mono text-[11px] font-medium opacity-75">
          <span>{shortDate(me.from)}</span>
          <span>1 square = 1 day</span>
          <span>{shortDate(me.to)}</span>
        </div>
      </In>

      <In after={1.3}>
        <p className="font-display text-[21px] leading-tight font-extrabold text-balance">
          {me.days.length > 0 && `${me.pct}%. `}
          {daysLine(me)}
        </p>
        {me.doubleDays > 0 && (
          <p className="mt-1.5 text-[14px] opacity-80">
            {n(me.checkIns, "check-in")} in all, with {n(me.doubleDays, "two-a-day", "two-a-days")}.
          </p>
        )}
      </In>
    </>
  );
}

function When({ me, tz }: { me: PersonYear; tz: string }) {
  const max = Math.max(...me.weekdays);
  const top = me.topWeekdays;
  const headline =
    top.length === 1 ? `You're a ${DAY_LONG[top[0]]} person.` : top.length <= 2 ? `${top.map((d) => `${DAY_LONG[d]}s`).join(" and ")}. That's you.` : "Any day will do.";
  return (
    <>
      <In>
        <Eyebrow>When you go</Eyebrow>
        <h2 className="font-big mt-[1.5cqh] text-[min(15cqw,10cqh)] leading-[0.9] text-balance">{headline}</h2>
      </In>
      <div className="my-auto grid grid-cols-7 items-end gap-2 py-[2cqh]" role="img" aria-label={`Days gone by weekday: ${me.weekdays.map((c, i) => `${DAY_LONG[i]} ${c}`).join(", ")}`}>
        {me.weekdays.map((count, i) => {
          const best = top.includes(i);
          return (
            <span key={i} className="flex flex-col items-center gap-1.5">
              <motion.span
                className={`font-mono text-[12px] tabular ${best ? "text-volt" : "text-muted"}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: ARRIVE + 0.8, duration: 0.3 }}
              >
                {count}
              </motion.span>
              <span className="flex h-[27cqh] w-full items-end">
                <motion.span
                  className={`w-full origin-bottom rounded-t-[5px] ${best ? "bg-volt" : "bg-surface-3"}`}
                  style={{ height: `${Math.max(count ? 5 : 1.5, (count / max) * 100)}%` }}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ delay: ARRIVE + 0.2 + i * 0.06, duration: 0.6, ease: SOFT }}
                />
              </span>
              <span className={`font-mono text-[11px] ${best ? "text-ink" : "text-muted"}`}>{DAY_LONG[i].slice(0, 3)}</span>
            </span>
          );
        })}
      </div>
      {me.clock && (
        <In after={0.9}>
          <Facts
            rows={[
              ["Usual time", clockLabel(me.clock.usual)],
              // With only one or two check-ins these would just repeat it.
              ...(me.clock.count > 2
                ? ([
                    ["Earliest", `${formatTime(me.clock.earliest, tz)}, ${shortDate(localDate(me.clock.earliest, tz))}`],
                    ["Latest", `${formatTime(me.clock.latest, tz)}, ${shortDate(localDate(me.clock.latest, tz))}`],
                  ] as [string, ReactNode][])
                : []),
            ]}
          />
        </In>
      )}
    </>
  );
}

/** Label on the left, answer on the right, hairlines between. */
function Facts({ rows, short = 9 }: { rows: [string, ReactNode][]; /** How many to keep on the shortest phones. */ short?: number }) {
  return (
    <dl>
      {rows.map(([label, value], i) => (
        <div key={label} className={`${i >= short ? TALL_ONLY : ""} relative flex items-baseline justify-between gap-4 py-[min(1.5cqh,12px)] before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-current before:opacity-15`}>
          <dt className="min-w-0 text-[14px] leading-snug opacity-75">{label}</dt>
          <dd className="shrink-0 text-right font-display text-[16px] leading-tight font-extrabold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Where({ me }: { me: PersonYear }) {
  const [home, ...rest] = me.gyms;
  const size = home.name.length <= 10 ? [23, 14] : home.name.length <= 20 ? [18, 11] : [13, 7.5];
  return (
    <>
      <In>
        <Eyebrow>Your spot</Eyebrow>
      </In>
      <In after={0.15}>
        <h2 className="font-big mt-[2cqh] line-clamp-4 leading-[0.88] [overflow-wrap:anywhere]" style={{ fontSize: fit(wordWidth(home.name), size[0], size[1]) }}>
          {home.name}
        </h2>
        <p className="mt-[2.5cqh] text-[17px] leading-snug font-medium text-pretty">
          {me.checkIns === 1 ? (
            "Your one and only check-in."
          ) : rest.length ? (
            <>
              {home.count} of your <span className="whitespace-nowrap">{me.checkIns} check-ins</span> happened here.
            </>
          ) : (
            `All ${n(me.checkIns, "check-in")}. Never once cheated on it.`
          )}
        </p>
      </In>
      {/* The club's pin, dropping onto the spot. Takes whatever room is left. */}
      <div aria-hidden className={`grid min-h-0 flex-1 place-items-center py-[2.5cqh] ${rest.length ? TALL_ONLY : ""}`}>
        <svg viewBox="14 8 72 88" className="wrapped-pin h-full max-h-[30cqh] min-h-0">
          <ellipse cx="50" cy="89" rx="15" ry="3.2" fill="#0f1114" opacity="0.14" />
          <path d="M50 13c-16.6 0-29 12.6-29 28.6C21 61 50 87 50 87s29-26 29-45.4C79 25.6 66.6 13 50 13z" fill="#0f1114" />
          <path d="m37.5 41.5 8.5 8.5 17-17.5" fill="none" stroke="#c8ff3d" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      {rest.length > 0 && (
        <In after={0.4} className="[@container_(max-height:620px)]:mt-auto">
          <Facts rows={rest.slice(0, 3).map((g) => [g.name, n(g.count, "check-in")])} short={1} />
        </In>
      )}
      {me.buddy && (
        <In after={0.65} className="mt-[2cqh]">
          <div className="rounded-[22px] bg-[#0f1114] p-5 text-ink">
            <div className="flex items-center gap-3">
              <span className="flex -space-x-2.5">
                <Face player={me.player} size={46} />
                <Face player={me.buddy.player} size={46} gap="#0f1114" />
              </span>
              <p className="font-mono text-[12px] tracking-[0.06em] text-muted uppercase">Gym buddy</p>
            </div>
            <p className="mt-3 font-display text-[22px] leading-tight font-extrabold">You and {me.buddy.player.name}</p>
            <p className="mt-1 text-[14px] text-ink-2">Same gym, same day, {times(me.buddy.days)}.</p>
          </div>
        </In>
      )}
    </>
  );
}

function Streaks({ me }: { me: PersonYear }) {
  const run = me.longestRun!;
  const rows: [string, ReactNode][] = [];
  if (me.weeksPlayed > 0) rows.push(["Weekly goals hit", `${me.weeksHit} of ${me.weeksPlayed}`]);
  if (me.bestWeekStreak > 1) rows.push(["Best goal streak", n(me.bestWeekStreak, "week")]);
  if (me.firstToGoal > 0) rows.push(["First to the goal", n(me.firstToGoal, "week")]);
  if (me.biggestWeek) rows.push(["Biggest week", `${n(me.biggestWeek.count, "check-in")}, ${weekRangeLabel(me.biggestWeek.weekStart)}`]);
  if (me.biggestMonth) rows.push(["Biggest month", `${MONTHS_LONG[me.biggestMonth.month]}, ${n(me.biggestMonth.days, "day")}`]);
  return (
    <>
      <In>
        <Eyebrow>Longest streak</Eyebrow>
      </In>
      <In after={0.1}>
        <p className="sr-only">{n(run.length, "day")} in a row.</p>
        <p aria-hidden className="font-big mt-[2cqh] text-[min(66cqw,34cqh)] leading-[0.78]">
          <CountUp to={run.length} after={0.15} />
        </p>
        <p aria-hidden className="font-big mt-[2cqh] text-[min(11cqw,7cqh)] leading-[0.9]">
          {run.length === 1 ? "day in a row" : "days in a row"}
        </p>
        <p className="mt-2 text-[15px] font-medium opacity-80">
          {run.length === 1 ? "Technically a streak. Technically." : `${shortDate(run.from)} to ${shortDate(run.to)}. No days off.`}
        </p>
      </In>
      <In after={0.7} className="mt-auto">
        <Facts rows={rows} />
      </In>
    </>
  );
}

/** "1,420 reps" of "Pushups", or "85 min" of "Abs". */
const amount = (c: ChallengeTotal) => `${c.total.toLocaleString("en-US")} ${c.challenge.unit}`;

function Extra({ me }: { me: PersonYear }) {
  const [top, ...rest] = me.challenges;
  const rows: [string, ReactNode][] = rest.slice(0, 4).map((c) => [`${c.challenge.emoji} ${c.challenge.name}`, amount(c)]);
  if (top && me.challengeDays > 0) rows.push(["Daily challenge finished", n(me.challengeDays, "day")]);
  if (top && me.hard) rows.push([`${me.hard.name}, everything ticked`, n(me.hard.days, "day")]);
  return (
    <>
      <In>
        <Eyebrow>Extra credit</Eyebrow>
      </In>
      <In after={0.1}>
        <p className="sr-only">{top ? `${amount(top)} of ${top.challenge.name}.` : `${n(me.hard!.days, "full day")} of ${me.hard!.name}.`}</p>
        <p aria-hidden className="font-big mt-[2cqh] text-volt" style={{ fontSize: fit(numberWidth(top ? top.total : me.hard!.days), 42, 24), lineHeight: 0.8 }}>
          <CountUp to={top ? top.total : me.hard!.days} after={0.15} />
        </p>
        <p aria-hidden className="font-big mt-[2cqh] text-[min(12cqw,7.5cqh)] leading-[0.92] text-balance">
          {top ? `${top.challenge.unit} of ${top.challenge.name.toLowerCase()}` : `full ${me.hard!.days === 1 ? "day" : "days"} of ${me.hard!.name}`}
        </p>
        <p className="mt-3 text-[15px] text-ink-2">{top ? "On top of the gym. Nobody asked you to. Well, the app did." : "Every single box ticked."}</p>
      </In>
      {rows.length > 0 && (
        <In after={0.7} className="mt-auto">
          <Facts rows={rows} />
        </In>
      )}
    </>
  );
}

function Group({ group: g }: { group: GroupYear }) {
  const size = g.members.length;
  const both = size === 2 ? "the two of you" : `all ${size} of you`;
  const top = g.challenges[0];
  const rows: [string, ReactNode][] = [
    [size === 2 ? "Days you both went" : "Days everyone went", g.everyoneDays || "Not once"],
    ...(g.longestRun && g.longestRun.length > 1 ? [["Days in a row someone was in", g.longestRun.length] as [string, ReactNode]] : []),
    ...(top ? [[`${top.challenge.name} between you`, amount(top)] as [string, ReactNode]] : []),
    ...(g.punishments > 0 ? [["Punishments earned", `${g.punishments}, ${g.punishmentsDone === g.punishments ? "all done" : `${g.punishmentsDone || "none"} done`}`] as [string, ReactNode]] : []),
  ];
  return (
    <>
      <In>
        <Eyebrow>Now, the group</Eyebrow>
        <span className={`mt-[2cqh] flex -space-x-1.5 ${TALL_ONLY}`}>
          {g.members.slice(0, 8).map((m) => (
            <Face key={m.player.id} player={m.player} size={40} gap={TONES.volt.background} />
          ))}
        </span>
      </In>
      <In after={0.1}>
        <p className="sr-only">{n(g.checkIns, "check-in")} between {both}.</p>
        <p aria-hidden className="font-big mt-[2.5cqh] leading-[0.8]" style={{ fontSize: fit(numberWidth(g.checkIns), 42, 23) }}>
          <CountUp to={g.checkIns} after={0.15} />
        </p>
        <p aria-hidden className="mt-[2.5cqh] font-display text-[min(5.3cqw,22px)] leading-tight font-extrabold">
          {g.checkIns === 1 ? "check-in" : "check-ins"} between {both}
        </p>
      </In>
      {g.weeks.length > 0 && (
        <In after={0.5} className="my-auto py-[2cqh]">
          {/* One box a week: a single row while they fit, two rows for a full year. */}
          <div aria-hidden className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(7, g.weeks.length > 16 ? Math.ceil(g.weeks.length / 2) : g.weeks.length)}, minmax(0, 1fr))` }}>
            {g.weeks.map((w) => (
              <span key={w.weekStart} className={`h-[min(26px,3.6cqh)] rounded-[4px] ${w.perfect ? "bg-volt-ink" : "shadow-[inset_0_0_0_1.5px_rgb(11_15_2/0.35)]"}`} />
            ))}
          </div>
          <p className="mt-2.5 text-[14.5px] font-medium">
            {g.perfectWeeks === 0 ? `${n(g.weeks.length, "week")}, and somebody missed in every one.` : `Everyone hit their goal in ${g.perfectWeeks} of ${n(g.weeks.length, "week")}.`}
          </p>
        </In>
      )}
      <In after={0.8} className={g.weeks.length ? "" : "mt-auto"}>
        <Facts rows={rows} short={3} />
      </In>
    </>
  );
}

/** Rows that fit on the slide. You're always one of them. */
const TABLE_ROWS = 7;

function Table({ group: g, me }: { group: GroupYear; me: PersonYear }) {
  const place = g.place[me.player.id];
  const tied = g.members.filter((m) => g.place[m.player.id] === place).length > 1;
  const mine = g.members.indexOf(me);
  const rows = mine < TABLE_ROWS ? g.members.slice(0, TABLE_ROWS) : [...g.members.slice(0, TABLE_ROWS - 1), me];
  const most = Math.max(1, g.members[0].days.length);
  const roomy = rows.length <= 4;
  const headline = !me.days.length ? "You were on the list." : place === 1 ? (tied ? "Tied for first." : "You won the year.") : `${tied ? "Tied for" : "You came"} ${ordinal(place)}.`;
  // Last place first, up to the winner.
  const wait = (i: number) => ARRIVE + 0.15 + (rows.length - 1 - i) * 0.16;
  return (
    <>
      <In>
        <Eyebrow>The final table</Eyebrow>
      </In>
      <div className="relative">
        {place === 1 && me.days.length > 0 && <Confetti count={40} spread={240} />}
        <In after={0.15 + rows.length * 0.16}>
          <h2 className={`font-big mt-[1.5cqh] text-[min(17cqw,11cqh)] leading-[0.88] ${place === 1 && me.days.length ? "text-volt" : ""}`}>{headline}</h2>
        </In>
      </div>
      <ol className={`my-auto flex flex-col py-[2cqh] ${roomy ? "gap-[3.4cqh]" : "gap-[min(2cqh,16px)]"}`}>
        {rows.map((m, i) => {
          const you = m === me;
          return (
            <motion.li
              key={m.player.id}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: wait(i), type: "spring", stiffness: 260, damping: 26 }}
              className="flex items-center gap-3"
            >
              <span className={`font-big shrink-0 leading-none ${roomy ? "w-9 text-[42px]" : "w-7 text-[26px]"} ${g.place[m.player.id] === 1 ? "text-volt" : "text-faint"}`}>{g.place[m.player.id]}</span>
              <Avatar player={m.player} size={roomy ? 54 : 38} ring={you} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className={`truncate font-display font-extrabold ${roomy ? "text-[20px]" : "text-[16px]"}`}>{you ? "You" : m.player.name}</span>
                  <span className="shrink-0 font-mono text-[12px] text-ink-2 tabular">
                    {m.days.length}
                    <span className="text-muted">
                      /{m.possible}
                      {roomy && " days"}
                    </span>
                  </span>
                </span>
                <span aria-hidden className={`mt-1.5 block overflow-hidden rounded-[3px] bg-surface-3 ${roomy ? "h-3" : "h-2"}`}>
                  <motion.span
                    className={`block h-full origin-left rounded-[3px] ${you ? "bg-volt" : "bg-[#9aa1ab]"}`}
                    style={{ width: `${(m.days.length / most) * 100}%` }}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: wait(i) + 0.1, duration: 0.6, ease: SOFT }}
                  />
                </span>
              </span>
            </motion.li>
          );
        })}
      </ol>
      <In after={0.5 + rows.length * 0.16} className={`text-[13px] text-muted ${TALL_ONLY}`}>
        Ranked by days with a check-in. Everyone&apos;s possible days start when they joined.
      </In>
    </>
  );
}

const AWARDS: Record<Award["key"], { title: string | ((v: number) => string); why: (v: number) => string }> = {
  first: { title: "First to the goal", why: (v) => `Got there first in ${n(v, "week")}` },
  // The earliest and latest regulars, whatever hour that is: 11 AM is no early bird.
  early: { title: (v) => (v < 9.5 * 60 ? "Early bird" : "First through the door"), why: (v) => `Usually in by ${clockLabel(v)}` },
  late: { title: (v) => (v >= 18 * 60 || v < 4 * 60 ? "Night owl" : "Fashionably late"), why: (v) => `Usually shows up at ${clockLabel(v)}` },
  reps: { title: "Rep machine", why: (v) => `Finished the daily challenge ${n(v, "time")}` },
  doubles: { title: "Two-a-day club", why: (v) => `Went twice in one day, ${n(v, "time")}` },
  weekend: { title: "Weekend warrior", why: (v) => `${n(v, "weekend day")} at the gym` },
  gyms: { title: "Gym tourist", why: (v) => `Checked in at ${n(v, "different gym")}` },
  sank: { title: "Sank the group", why: (v) => `Missed ${n(v, "weekly goal")}. Everyone paid` },
};
const AWARD_ORDER: Award["key"][] = ["first", "early", "late", "reps", "doubles", "weekend", "gyms"];

function Awards({ awards, me }: { awards: Award[]; me: PersonYear }) {
  // Five good ones, new names before repeats, then the one nobody wants.
  const ranked = AWARD_ORDER.flatMap((k) => awards.filter((a) => a.key === k));
  const fresh = ranked.filter((a, i) => a.winners.some((w) => !ranked.slice(0, i).some((b) => b.winners.some((x) => x.id === w.id))));
  const picked = new Set(fresh.slice(0, 5));
  for (const a of ranked) if (picked.size < 5) picked.add(a);
  const good = ranked.filter((a) => picked.has(a));
  const list = [...good, ...awards.filter((a) => a.key === "sank")];
  const who = (p: Player) => (p.id === me.player.id ? "You" : p.name);
  return (
    <>
      <In>
        <Eyebrow>And the awards go to</Eyebrow>
      </In>
      <ul className="mt-[2.5cqh] flex min-h-0 flex-1 flex-col justify-around">
        {list.map((a, i) => {
          const mine = a.winners.some((w) => w.id === me.player.id);
          const { title, why } = AWARDS[a.key];
          return (
            <motion.li
              key={a.key}
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: ARRIVE + 0.1 + i * 0.28, type: "spring", stiffness: 260, damping: 24 }}
              className="flex items-center gap-3.5"
            >
              <span className="flex w-[52px] shrink-0 justify-center -space-x-5">
                {a.winners.map((w, k) => (
                  <Face key={w.id} player={w} size={a.winners.length > 1 ? 36 : 48} gap={k ? TONES.paper.background : undefined} />
                ))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-tight font-medium opacity-75">{typeof title === "string" ? title : title(a.value)}</span>
                <span className="font-big flex items-center gap-2 text-[min(8.4cqw,5.2cqh)] leading-[1.02]">
                  <span className="truncate">{joinNames(a.winners.map(who))}</span>
                  {mine && <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${a.key === "sank" ? "bg-problem" : "bg-volt shadow-[0_0_0_2px_#0f1114]"}`} />}
                </span>
                <span className="block text-[13px] leading-tight opacity-75">{why(a.value)}</span>
              </span>
            </motion.li>
          );
        })}
      </ul>
    </>
  );
}

function Summary({ me, group, year }: { me: PersonYear; group: GroupYear | null; year: number }) {
  const cells: [string, ReactNode][] = [["Check-ins", me.checkIns.toLocaleString("en-US")]];
  if (me.longestRun) cells.push(["Longest streak", n(me.longestRun.length, "day")]);
  if (me.weeksPlayed) cells.push(["Goals hit", `${me.weeksHit} of ${me.weeksPlayed}`]);
  if (group && me.days.length) cells.push(["Finished", `${ordinal(group.place[me.player.id])} of ${group.members.length}`]);
  if (me.clock) cells.push(["Usual time", clockLabel(me.clock.usual)]);
  if (me.topWeekdays.length === 1) cells.push(["Top day", DAY_LONG[me.topWeekdays[0]]]);
  return (
    <>
      <In>
        <Eyebrow>Your year on one card</Eyebrow>
      </In>
      {/* Clear of the two buttons under it. */}
      <In after={0.15} className="my-auto pb-[64px]">
        <div className="relative overflow-hidden rounded-[26px] bg-volt p-[6cqw] text-volt-ink">
          <div className="flex items-center gap-3">
            <Face player={me.player} size={48} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-[20px] leading-tight font-extrabold">{me.player.name}</p>
              <p className="text-[13px] font-medium opacity-75">{year} Wrapped</p>
            </div>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#15181c]">
              <Mark size={24} />
            </span>
          </div>
          <p className="sr-only">
            {me.days.length} of {me.possible}
          </p>
          <OutOf days={me.days.length} possible={me.possible} wide={36} tall={20} room={72} className="mt-[3cqh]">
            {me.days.length}
          </OutOf>
          <p className="mt-[1.4cqh] text-[15px] font-semibold">days at the gym</p>
          <dl className="mt-[3cqh] grid grid-cols-2 gap-x-4 gap-y-[1.8cqh]">
            {cells.map(([label, value]) => (
              <div key={label}>
                <dt className="text-[12.5px] font-medium opacity-75">{label}</dt>
                <dd className="font-big mt-0.5 text-[min(7.1cqw,4.8cqh)] leading-none">{value}</dd>
              </div>
            ))}
          </dl>
          {me.gyms[0] && (
            <p className={`mt-[2.4cqh] truncate border-t border-volt-ink/20 pt-[1.8cqh] text-[13.5px] font-medium ${TALL_ONLY}`}>
              <span className="opacity-75">Home gym: </span>
              {me.gyms[0].name}
            </p>
          )}
        </div>
      </In>
    </>
  );
}
