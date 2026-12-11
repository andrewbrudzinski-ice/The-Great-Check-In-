/** The one day the "lock in" reminder pops up, on the phone's own calendar (YYYY-MM-DD). */
export const REMINDER_DAY = "2026-12-11";

/** True all day on REMINDER_DAY, by the phone's local date. */
export function isReminderDay(now: Date): boolean {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return day === REMINDER_DAY;
}
