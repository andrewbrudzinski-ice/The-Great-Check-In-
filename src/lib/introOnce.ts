/**
 * Runs in <head> before the first paint: after the intro has played once in
 * this tab, mark the page so it doesn't play again on a reload. A fresh app
 * start (or a new tab) gets it again.
 *
 * Keep this out of "use client" files. From one of those, the layout gets a
 * pointer to a script file instead of the text, React has to wait for it
 * inside <head>, and it can then lose its place in the page (error #418).
 */
export const INTRO_ONCE = `try{if(sessionStorage.getItem("tgci-intro"))document.documentElement.classList.add("no-intro");else sessionStorage.setItem("tgci-intro","1")}catch(e){}`;
