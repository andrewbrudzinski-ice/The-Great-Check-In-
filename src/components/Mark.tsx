"use client";

import { motion } from "motion/react";

/**
 * The club's mark: a map pin with a check in it, a check-in at the gym.
 * Inside the app it's a lime pin with a dark check (on the dark background).
 * The Home Screen icon flips it: black pin, lime check, on a lime tile
 * (public/icon.svg and the PNGs next to it).
 */
const PIN = "M50 13c-16.6 0-29 12.6-29 28.6C21 61 50 87 50 87s29-26 29-45.4C79 25.6 66.6 13 50 13z";
const CHECK = "m37.5 41.5 8.5 8.5 17-17.5";

export function Mark({ size = 24, draw = false, className }: { size?: number; draw?: boolean; className?: string }) {
  if (!draw) {
    return (
      <svg width={size} height={size} viewBox="12 12 76 76" aria-hidden className={className}>
        <path d={PIN} fill="var(--color-volt)" />
        <path d={CHECK} fill="none" stroke="var(--color-volt-ink)" strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  // Drawn in: the pin drops into place, then the check ticks.
  return (
    <svg width={size} height={size} viewBox="12 12 76 76" aria-hidden className={className} overflow="visible">
      <motion.path
        d={PIN}
        fill="var(--color-volt)"
        initial={{ y: -14, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.15, type: "spring", stiffness: 420, damping: 20 }}
      />
      <motion.path
        d={CHECK}
        fill="none"
        stroke="var(--color-volt-ink)"
        strokeWidth={8}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ delay: 0.5, duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}
      />
    </svg>
  );
}
