"use client";

import { shortDate } from "@/lib/week";
import { REPPED } from "@/lib/repped";

/** The way into Repped, on Home for the first week of January only. */
export function ReppedCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="pressable relative mt-5 flex h-[128px] w-full items-center overflow-hidden rounded-[22px] bg-surface px-5 text-left shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
    >
      <span className="relative z-10">
        <span className="font-big block text-[32px] leading-[0.92]">
          {REPPED.year}
          <br />
          Repped
        </span>
        <span className="mt-2 block text-[13px] leading-[1.35] text-ink-2">
          Your year at the gym
          <br />
          Here until {shortDate(REPPED.closes)}
        </span>
      </span>
      {/* A few of the slides, fanned out. */}
      <span aria-hidden className="absolute top-4 right-4 h-[120px] w-[112px] max-[359px]:-right-1">
        <span className="absolute right-[52px] h-[120px] w-[62px] origin-bottom -rotate-[14deg] rounded-[12px] bg-ember" />
        <span className="absolute right-[26px] h-[120px] w-[62px] origin-bottom -rotate-[3deg] rounded-[12px] bg-ink shadow-[-5px_0_14px_-4px_rgb(0_0_0/0.5)]" />
        <span className="absolute right-0 grid h-[120px] w-[62px] origin-bottom rotate-[8deg] place-items-center rounded-[12px] bg-volt pb-7 text-volt-ink shadow-[-5px_0_14px_-4px_rgb(0_0_0/0.5)]">
          <svg width="26" height="26" viewBox="0 0 16 16" fill="currentColor">
            <path d="M4 2.2v11.6a.6.6 0 0 0 .9.5l9-5.8a.6.6 0 0 0 0-1l-9-5.8a.6.6 0 0 0-.9.5z" />
          </svg>
        </span>
      </span>
    </button>
  );
}
