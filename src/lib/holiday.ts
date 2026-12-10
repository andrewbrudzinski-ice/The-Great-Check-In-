/** December through New Year's Day, on the phone's own calendar: snow season in the app. */
export function isHolidaySeason(now: Date): boolean {
  return now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() === 1);
}
