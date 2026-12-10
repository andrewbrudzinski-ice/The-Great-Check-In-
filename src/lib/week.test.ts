import { test } from "node:test";
import assert from "node:assert/strict";
import { firstWeekOf, weekYear } from "./week.ts";

test("a year's first week starts on its first Monday", () => {
  assert.equal(firstWeekOf(2026), "2026-01-05"); // Jan 1 was a Thursday
  assert.equal(firstWeekOf(2027), "2027-01-04"); // Jan 1 is a Friday
  assert.equal(firstWeekOf(2029), "2029-01-01"); // Jan 1 is a Monday
});

test("a week belongs to the year its Monday is in", () => {
  assert.equal(weekYear("2026-12-28"), 2026); // runs into Jan 3, 2027
  assert.equal(weekYear("2027-01-04"), 2027);
});
