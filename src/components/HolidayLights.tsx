"use client";

import { useEffect, useState } from "react";
import { afterIntro } from "./LaunchIntro";

/** Height of the string, wire to the bottom of the glow, in CSS px. Shell gives pages room for it. */
const LIGHTS_HEIGHT = 32;

// Classic multicolour set, in the order they repeat along the wire.
const COLORS = ["#ff3b4e", "#ffc53d", "#36d977", "#3fa7ff", "#ff6ad5"];
const ANCHOR_Y = 2; // where the wire is clipped to the top of the screen
const SAG = 9; // how far the wire droops between clips
const SPAN = 62; // roughly how far apart the clips are; two bulbs hang on each span

/** A steady pseudo-random number in [0, 1) for bulb i, so a resize doesn't reshuffle the string. */
function rand(i: number, salt: number) {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function useWidth() {
  const [w, setW] = useState(0);
  useEffect(() => {
    const read = () => setW(window.innerWidth);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return w;
}

/**
 * A string of Christmas lights along the top of the screen in the holidays.
 * Clipped at the top every ~62px and sagging between; each bulb glows and twinkles
 * on its own beat. After the launch intro they switch on one by one, left to right.
 * With Reduce Motion on they simply stay lit.
 */
export function HolidayLights() {
  const w = useWidth();
  // Lit after the launch intro, so the switch-on sweep is something you actually see.
  const [on, setOn] = useState(false);
  useEffect(() => {
    let raf = 0;
    // Two frames, so the bulbs paint unlit first and the sweep actually plays.
    const stop = afterIntro(() => {
      raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => setOn(true))));
    });
    return () => {
      stop();
      cancelAnimationFrame(raf);
    };
  }, []);
  if (!w) return null;

  const spans = Math.max(4, Math.round(w / SPAN));
  const s = w / spans;
  const ctrl = ANCHOR_Y + SAG * 2; // quadratic control point giving a SAG-deep droop
  let wire = `M0 ${ANCHOR_Y}`;
  for (let k = 0; k < spans; k++) wire += ` Q${(k + 0.5) * s} ${ctrl} ${(k + 1) * s} ${ANCHOR_Y}`;

  const bulbs: { i: number; x: number; y: number; tilt: number; color: number; dur: number; delay: number }[] = [];
  for (let k = 0; k < spans; k++) {
    for (const t of [0.25, 0.75]) {
      const i = k * 2 + (t > 0.5 ? 1 : 0);
      const x = (k + t) * s;
      const y = ANCHOR_Y + 2 * t * (1 - t) * (ctrl - ANCHOR_Y);
      // Hang roughly square to the wire, with a little wobble so it looks hand-strung.
      const slope = (2 * (1 - 2 * t) * (ctrl - ANCHOR_Y)) / s;
      const tilt = (Math.atan(slope) * 180) / Math.PI * 0.6 + (rand(i, 1) - 0.5) * 16;
      bulbs.push({
        i,
        x,
        y,
        tilt,
        color: i % COLORS.length,
        dur: 2.2 + rand(i, 2) * 2.6,
        delay: -rand(i, 3) * 5,
      });
    }
  }

  return (
    <div
      aria-hidden
      className={`holiday-lights pointer-events-none fixed inset-x-0 top-[var(--safe-top)] z-[45] ${on ? "is-on" : ""}`}
      style={{ height: LIGHTS_HEIGHT }}
    >
      <svg width={w} height={LIGHTS_HEIGHT} viewBox={`0 0 ${w} ${LIGHTS_HEIGHT}`} className="block overflow-visible">
        <defs>
          {COLORS.map((c, n) => (
            <radialGradient key={`g${n}`} id={`hl-glow-${n}`}>
              <stop offset="0" stopColor={c} stopOpacity="0.6" />
              <stop offset="0.45" stopColor={c} stopOpacity="0.2" />
              <stop offset="1" stopColor={c} stopOpacity="0" />
            </radialGradient>
          ))}
          {COLORS.map((c, n) => (
            <radialGradient key={`b${n}`} id={`hl-bulb-${n}`} cx="0.4" cy="0.35" r="0.75">
              <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
              <stop offset="0.3" stopColor={c} />
              <stop offset="1" stopColor={c} stopOpacity="0.85" />
            </radialGradient>
          ))}
        </defs>
        <path d={wire} fill="none" stroke="#2f4a33" strokeWidth="1.6" strokeLinecap="round" />
        {bulbs.map((b) => (
          <g key={b.i} transform={`translate(${b.x.toFixed(1)} ${b.y.toFixed(1)}) rotate(${b.tilt.toFixed(1)})`}>
            {/* Unlit glass underneath, so a dimmed bulb still reads as a bulb. */}
            <path d={BULB} fill={COLORS[b.color]} opacity="0.28" />
            <g className="hl-on" style={{ transitionDelay: `${(b.x / w) * 0.9}s` }}>
              <g
                className="hl-twinkle"
                style={{ animationDuration: `${b.dur.toFixed(2)}s`, animationDelay: `${b.delay.toFixed(2)}s` }}
              >
                <circle cx="0" cy="11" r="13" fill={`url(#hl-glow-${b.color})`} />
                <path d={BULB} fill={`url(#hl-bulb-${b.color})`} />
                <ellipse cx="-1.4" cy="8.6" rx="0.9" ry="2" fill="#fff" opacity="0.7" />
              </g>
            </g>
            {/* Socket */}
            <rect x="-2.6" y="-0.5" width="5.2" height="5.5" rx="1.2" fill="#29402c" />
            <rect x="-2.6" y="3.4" width="5.2" height="0.9" fill="#3d5c41" />
          </g>
        ))}
      </svg>
    </div>
  );
}

// A C9-style bulb hanging from its socket at the origin: rounded shoulders, pointed tip.
const BULB = "M-3 4.6C-5.6 7.4 -5.2 12.6 0 17.6C5.2 12.6 5.6 7.4 3 4.6Z";
