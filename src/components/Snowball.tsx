"use client";

import { motion } from "motion/react";
import { useMemo } from "react";
import { createPortal } from "react-dom";

/**
 * Where a snowball lands: `x`/`y` on the screen, `bx`/`by` inside the button
 * it hits (for the splat, which is drawn in the button so its edges clip it).
 */
export type SnowballHit = { id: number; x: number; y: number; bx: number; by: number };

/** Seconds from the tap to the hit. */
export const SNOWBALL_FLIGHT = 0.42;
/** Seconds from the tap until the hit is over: the button has stopped shaking and the burst of snow has dropped away. */
export const SNOWBALL_DONE = SNOWBALL_FLIGHT + 0.85;

// Anything that waits for the hit starts its keyframes invisible: while a delayed
// animation waits, the browser already shows its first frame.

/** Arc + burst: the thrown ball (with a faint trail) and the snow that bursts off on impact, over everything. */
export function SnowballFlight({ hit }: { hit: SnowballHit }) {
  const plan = useMemo(() => {
    // Lobbed from just off one side of the screen, above the button, in a curve.
    const fromLeft = Math.random() < 0.5;
    const sx = fromLeft ? -40 : window.innerWidth + 40;
    const sy = Math.max(-40, hit.y - 240 - Math.random() * 140);
    const cx = (sx + hit.x) / 2;
    const cy = Math.min(sy, hit.y) - 80 - Math.random() * 60;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i <= 12; i++) {
      const t = Math.pow(i / 12, 1.25); // picks up speed as it comes in
      const u = 1 - t;
      xs.push(u * u * sx + 2 * u * t * cx + t * t * hit.x);
      ys.push(u * u * sy + 2 * u * t * cy + t * t * hit.y);
    }
    const carry = fromLeft ? 1 : -1;
    const chunks = Array.from({ length: 16 }, () => {
      const a = Math.random() * Math.PI * 2;
      const d = 22 + Math.random() * 46;
      return {
        dx: Math.cos(a) * d + carry * 12,
        dy: Math.sin(a) * d * 0.7 - 16,
        fall: 30 + Math.random() * 40,
        size: 3 + Math.random() * 5,
        t: 0.5 + Math.random() * 0.3,
      };
    });
    return { xs, ys, chunks };
  }, [hit]);

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[90] overflow-hidden" aria-hidden>
      {/* The ball and two faint copies just behind it, for a sense of speed. */}
      {[2, 1, 0].map((k) => {
        const size = 26 - k * 4;
        const peak = [1, 0.2, 0.08][k];
        return (
          <motion.span
            key={k}
            className="absolute top-0 left-0 rounded-full"
            style={{
              width: size,
              height: size,
              marginLeft: -size / 2,
              marginTop: -size / 2,
              background: "radial-gradient(circle at 34% 30%, #ffffff 0%, #f2f6fa 42%, #c9d4e0 100%)",
              boxShadow: k ? undefined : "0 8px 16px -6px rgb(0 0 0 / 0.6), inset -2px -3px 5px rgb(110 130 150 / 0.35)",
            }}
            initial={{ x: plan.xs[0], y: plan.ys[0], opacity: k ? 0 : 1 }}
            animate={{
              x: plan.xs,
              y: plan.ys,
              scale: plan.xs.map((_, i) => 0.8 + (i / 12) * 0.3),
              opacity: k ? plan.xs.map((_, i) => (i === 0 || i >= 11 ? 0 : peak)) : peak,
              transitionEnd: { opacity: 0 },
            }}
            transition={{ duration: SNOWBALL_FLIGHT, delay: k * 0.02, ease: "linear" }}
          />
        );
      })}
      {/* Puff */}
      <motion.span
        className="absolute top-0 left-0 h-10 w-10 rounded-full border-2 border-white/70"
        style={{ marginLeft: -20, marginTop: -20 }}
        initial={{ x: hit.x, y: hit.y, opacity: 0, scale: 0.3 }}
        animate={{ opacity: [0, 0.8, 0], scale: [0.3, 0.32, 1.8] }}
        transition={{ duration: 0.38, delay: SNOWBALL_FLIGHT, ease: "easeOut", times: [0, 0.02, 1] }}
      />
      {/* Bits of snow bursting off, then dropping away */}
      {plan.chunks.map((c, i) => (
        <motion.span
          key={i}
          className="absolute top-0 left-0 rounded-full bg-[#f4f7fa]"
          style={{ width: c.size, height: c.size, marginLeft: -c.size / 2, marginTop: -c.size / 2 }}
          initial={{ x: hit.x, y: hit.y, opacity: 0 }}
          animate={{
            x: [hit.x, hit.x, hit.x + c.dx * 0.75, hit.x + c.dx],
            y: [hit.y, hit.y, hit.y + c.dy, hit.y + c.dy + c.fall],
            opacity: [0, 1, 1, 0],
            scale: [1, 1, 1, 0.5],
          }}
          transition={{ duration: c.t, delay: SNOWBALL_FLIGHT, ease: "easeOut", times: [0, 0.01, 0.4, 1] }}
        />
      ))}
    </div>,
    document.body,
  );
}

/** A lumpy, smooth-edged blob with a few drops thrown off it, in a 100×100 box centred on 0,0. */
function splatShape() {
  const n = 11;
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
    const r = Math.random() < 0.3 ? 30 + Math.random() * 9 : 19 + Math.random() * 8;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  const mid = (p: number[], q: number[]) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const f = (p: number[]) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  let d = `M ${f(mid(pts[n - 1], pts[0]))}`;
  for (let i = 0; i < n; i++) d += ` Q ${f(pts[i])} ${f(mid(pts[i], pts[(i + 1) % n]))}`;
  const drops = Array.from({ length: 6 }, () => {
    const a = Math.random() * Math.PI * 2;
    const r = 33 + Math.random() * 12;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, r: 1.6 + Math.random() * 3 };
  });
  return { d: d + " Z", drops };
}

/** The splat left on the button: it lands with a little squash, sits a moment, then slides and melts away. */
export function SnowSplat({ hit }: { hit: SnowballHit }) {
  const shape = useMemo(() => splatShape(), []);
  const grad = `splat-${hit.id}`;
  return (
    <motion.svg
      aria-hidden
      className="pointer-events-none absolute"
      width={78}
      height={78}
      viewBox="-50 -50 100 100"
      style={{ left: hit.bx - 39, top: hit.by - 39 }}
      initial={{ scale: 0, opacity: 0 }}
      animate={{ scale: [0.35, 0.35, 1.12, 1, 1, 1], opacity: [0, 1, 1, 1, 1, 0], y: [0, 0, 0, 1, 2, 7] }}
      transition={{ duration: 1.6, delay: SNOWBALL_FLIGHT, times: [0, 0.005, 0.07, 0.14, 0.5, 1], ease: "easeOut" }}
    >
      <defs>
        <radialGradient id={grad} cx="42%" cy="38%" r="62%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.65" stopColor="#eef3f8" />
          <stop offset="1" stopColor="#c9d4df" />
        </radialGradient>
      </defs>
      <path d={shape.d} fill={`url(#${grad})`} />
      {shape.drops.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={p.r} fill="#eef3f8" />
      ))}
    </motion.svg>
  );
}
