"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { haptics } from "@/lib/haptics";
import { isReminderDay } from "@/lib/reminder";
import { afterIntro } from "./LaunchIntro";
import { Mark } from "./Mark";

// Set once you tap the lock: after that it never shows on this device again.
const KEY = "tgci-lockin-reminder";

/**
 * A one-day popup (see REMINDER_DAY), right after the launch intro, on whatever
 * screen the app opens to. The only way out is the 🔒 button; once tapped, it's gone for good.
 */
export function LockInReminder() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isReminderDay(new Date())) return;
    try {
      if (localStorage.getItem(KEY)) return;
    } catch {
      /* storage blocked: still show it */
    }
    return afterIntro(() => setOpen(true));
  }, []);

  useEffect(() => {
    if (open) button.current?.focus();
  }, [open]);

  function lockIn() {
    haptics.tap();
    setOpen(false);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* ignore */
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] grid place-items-center px-6 pt-[var(--safe-top)] pb-[var(--safe-bottom)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          {/* No way out but the lock: tapping outside does nothing. */}
          <div aria-hidden className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="lockin-title"
            className="relative w-full max-w-sm overflow-hidden rounded-[28px] border border-line-strong bg-surface px-6 pt-8 pb-6 text-center shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
            initial={{ scale: 0.9, y: 18 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.96, y: 8 }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
          >
            {/* Lime glow behind the mark. */}
            <div
              aria-hidden
              className="pointer-events-none absolute -top-28 left-1/2 h-60 w-80 -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(200,255,61,0.2),transparent)]"
            />
            <Mark size={40} className="relative mx-auto" />
            <h2 id="lockin-title" className="relative mt-6">
              <span className="block text-[16px] text-ink-2">This is just a friendly reminder to</span>
              {/* Stamps down a beat after the card lands. */}
              <motion.span
                className="font-big mt-3 block text-[68px] leading-[0.84] text-volt uppercase"
                initial={{ scale: 1.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.22, type: "spring", stiffness: 520, damping: 17 }}
              >
                LOCK TF IN!
              </motion.span>
            </h2>
            <button
              ref={button}
              onClick={lockIn}
              aria-label="Lock in"
              className="pressable relative mt-8 h-[56px] w-full rounded-2xl bg-volt text-[26px] leading-none"
            >
              🔒
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
