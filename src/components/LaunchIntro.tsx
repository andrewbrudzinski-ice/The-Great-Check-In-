"use client";

import { useEffect, useState } from "react";

const DONE = "tgci-intro-done";

/** Run `cb` once the launch intro is out of the way (straight away if it isn't playing). Returns a cancel function. */
export function afterIntro(cb: () => void): () => void {
  const el = document.querySelector(".launch-intro");
  if (!el || getComputedStyle(el).display === "none") {
    cb();
    return () => {};
  }
  window.addEventListener(DONE, cb, { once: true });
  return () => window.removeEventListener(DONE, cb);
}

/**
 * The opening moment when the app starts. The iPhone launch screen
 * (public/splash) is this intro's first frame (the dark screen and its lime
 * glow), so iOS hands over without a jump and it plays straight on: the pin
 * drops in and stamps down, the name rises, two GPS pings ripple out from the
 * pin's tip, a lime bar sweeps under the name, and it all zooms away to reveal
 * the app, which has been loading underneath the whole time. About two
 * seconds; tap to skip.
 *
 * It's in the page's HTML and animated with CSS (globals.css, "Launch intro"),
 * so it plays from the very first frame, before any JavaScript has run. It
 * plays once per app start / browser tab (see INTRO_ONCE in layout.tsx) and
 * never with Reduce Motion.
 */
export function LaunchIntro() {
  const [gone, setGone] = useState(false);
  // Let whatever waits for the intro (the Monday results reveal) go ahead.
  useEffect(() => {
    if (gone) window.dispatchEvent(new Event(DONE));
  }, [gone]);
  if (gone) return null;
  return (
    <div
      className="launch-intro"
      aria-hidden
      onClick={() => setGone(true)}
      onAnimationEnd={(e) => e.animationName === "intro-out" && setGone(true)}
    >
      <div className="launch-intro__glow" />
      <div className="launch-intro__wrap">
        <div className="launch-intro__pin">
          <span className="launch-intro__ping" />
          <span className="launch-intro__ping launch-intro__ping--late" />
          <svg width="92" height="92" viewBox="12 12 76 76">
            <path d="M50 13c-16.6 0-29 12.6-29 28.6C21 61 50 87 50 87s29-26 29-45.4C79 25.6 66.6 13 50 13z" fill="var(--color-volt)" />
            <path d="m37.5 41.5 8.5 8.5 17-17.5" fill="none" stroke="var(--color-volt-ink)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div className="launch-intro__word">The Great Check In</div>
      </div>
    </div>
  );
}

/**
 * Runs in <head> before the first paint: after the intro has played once in
 * this tab, mark the page so it doesn't play again on a reload. A fresh app
 * start (or a new tab) gets it again.
 */
export const INTRO_ONCE = `try{if(sessionStorage.getItem("tgci-intro"))document.documentElement.classList.add("no-intro");else sessionStorage.setItem("tgci-intro","1")}catch(e){}`;
