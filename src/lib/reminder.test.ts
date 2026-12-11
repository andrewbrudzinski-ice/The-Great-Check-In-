import { test } from "node:test";
import assert from "node:assert/strict";
import { isReminderDay } from "./reminder.ts";

test("reminder: only on Dec 11, 2026 by the phone's own clock", () => {
  assert.equal(isReminderDay(new Date(2026, 11, 10, 23, 59, 59)), false);
  assert.equal(isReminderDay(new Date(2026, 11, 11, 0, 0, 0)), true);
  assert.equal(isReminderDay(new Date(2026, 11, 11, 23, 59, 59)), true);
  assert.equal(isReminderDay(new Date(2026, 11, 12, 0, 0, 0)), false);
  assert.equal(isReminderDay(new Date(2027, 11, 11, 12, 0, 0)), false);
});
