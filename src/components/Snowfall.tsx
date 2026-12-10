"use client";

import { useEffect, useRef, useState } from "react";
import { afterIntro } from "./LaunchIntro";

/** December through New Year's Day, on the phone's own calendar. */
export function isHolidaySeason(now: Date): boolean {
  return now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() === 1);
}

/**
 * A flurry of little snowflakes that drifts across the screen for a few
 * seconds once the launch intro has zoomed away. Holiday season only, once per
 * app start (it rides on the intro, so a reload doesn't bring it back), never
 * with Reduce Motion. It sits on top of everything and taps go straight
 * through it.
 */
export function Snowfall() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const intro = document.querySelector(".launch-intro");
    if (!intro || getComputedStyle(intro).display === "none") return; // not playing this time: no intro, no snow
    if (!isHolidaySeason(new Date())) return;
    let started = false;
    const start = () => {
      if (!started) setOn(true);
      started = true;
    };
    const cancel = afterIntro(start);
    // In case the intro finished before the app was ready to hear about it.
    const t = window.setTimeout(start, Math.max(0, 2600 - performance.now()));
    return () => {
      cancel();
      window.clearTimeout(t);
    };
  }, []);
  return on ? <Flurry onDone={() => setOn(false)} /> : null;
}

/** How long the flurry lasts, and when it starts to fade (seconds). */
const LENGTH = 7;
const FADE_FROM = 5.2;

type Flake = {
  x: number;
  y: number;
  /** 0 = far away (small, slow, dim) … 1 = close (big, fast, bright). */
  depth: number;
  vx: number;
  vy: number;
  r: number;
  sway: number;
  swayHz: number;
  phase: number;
  /** A six-armed crystal rather than a dot. */
  crystal: boolean;
  spin: number;
  angle: number;
  delay: number;
};

function makeFlakes(w: number, h: number): Flake[] {
  const n = Math.round(Math.min(170, Math.max(70, (w * h) / 4200)));
  return Array.from({ length: n }, () => {
    const depth = Math.random();
    const crystal = Math.random() < 0.22;
    const vy = 55 + depth * 120;
    // A third are already falling as the intro zooms away, so it starts at once; the rest drift
    // in from above, or blow in from the left, since the wind carries them right.
    const where = Math.random();
    const already = where < 0.34;
    const fromSide = !already && where < 0.55;
    return {
      x: fromSide ? -20 - Math.random() * 60 : Math.random() * (w + 80) - 80,
      y: already ? Math.random() * h * 0.55 : fromSide ? Math.random() * h * 0.6 : -10 - Math.random() * 40,
      depth,
      vx: (18 + Math.random() * 30) * (0.6 + depth),
      vy,
      r: crystal ? 3.6 + depth * 3.4 : 0.9 + depth * 2.1,
      sway: 6 + Math.random() * 14,
      swayHz: 0.35 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2,
      crystal,
      spin: (Math.random() - 0.5) * 1.6,
      angle: Math.random() * Math.PI,
      delay: already ? Math.random() * 0.4 : Math.random() * 2.6,
    };
  });
}

function drawCrystal(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * r, sin * r);
    // A little V near the tip of each arm.
    const bx = cos * r * 0.58;
    const by = sin * r * 0.58;
    const b = r * 0.32;
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(a + 0.75) * b, by + Math.sin(a + 0.75) * b);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(a - 0.75) * b, by + Math.sin(a - 0.75) * b);
  }
  ctx.stroke();
}

function Flurry({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const flakes = makeFlakes(w, h);
    let raf = 0;
    let t0 = 0;
    const frame = (now: number) => {
      if (!t0) t0 = now;
      const t = (now - t0) / 1000;
      if (t >= LENGTH) return done.current();
      const fade = Math.min(1, t / 0.4) * (t < FADE_FROM ? 1 : 1 - (t - FADE_FROM) / (LENGTH - FADE_FROM));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#f4f5f6";
      ctx.strokeStyle = "#f4f5f6";
      ctx.lineCap = "round";
      for (const f of flakes) {
        const life = t - f.delay;
        if (life < 0) continue;
        const x = f.x + f.vx * life + Math.sin(f.phase + life * f.swayHz * Math.PI * 2) * f.sway;
        const y = f.y + f.vy * life;
        if (y - f.r > h || x - f.r > w) continue;
        ctx.globalAlpha = fade * (0.35 + f.depth * 0.55) * Math.min(1, life / 0.5);
        if (f.crystal) {
          ctx.lineWidth = 0.8 + f.depth * 0.6;
          ctx.setTransform(dpr, 0, 0, dpr, x * dpr, y * dpr);
          ctx.rotate(f.angle + f.spin * life);
          drawCrystal(ctx, f.r);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 z-[95] h-full w-full" aria-hidden />;
}
