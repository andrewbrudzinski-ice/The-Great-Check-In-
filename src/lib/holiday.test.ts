import { test } from "node:test";
import assert from "node:assert/strict";
import { isHolidaySeason } from "./holiday.ts";

test("holiday season runs from December 1 through New Year's Day", () => {
  assert.equal(isHolidaySeason(new Date(2026, 10, 30)), false);
  assert.equal(isHolidaySeason(new Date(2026, 11, 1)), true);
  assert.equal(isHolidaySeason(new Date(2026, 11, 31, 23, 59)), true);
  assert.equal(isHolidaySeason(new Date(2027, 0, 1)), true);
  assert.equal(isHolidaySeason(new Date(2027, 0, 2)), false);
});
