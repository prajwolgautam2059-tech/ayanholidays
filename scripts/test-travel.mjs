// Run with node --experimental-strip-types --test scripts/test-travel.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { paymentStatus, toPaisa, tripStatus, nepalToday, tripDates } from "../lib/travel.ts";

test("NPR deposits and full settlement use integer paisa", () => {
  assert.equal(toPaisa("1.05"), 105);
  assert.equal(toPaisa("14999.9"), 1499990);
  assert.equal(toPaisa("0.10") + toPaisa("0.20"), toPaisa("0.30"));
  assert.equal(paymentStatus(100, 0), "Unpaid");
  assert.equal(paymentStatus(100, 25), "Part paid");
  assert.equal(paymentStatus(100, 100), "Paid");
});

test("travel dates include departure and return, even for day trips", () => {
  const status = day => tripStatus("2026-12-22", "2026-12-23", day);
  assert.equal(status("2026-12-21"), "Upcoming");
  assert.equal(status("2026-12-22"), "Ongoing");
  assert.equal(status("2026-12-23"), "Ongoing");
  assert.equal(status("2026-12-24"), "Completed");
  assert.equal(tripStatus("2026-12-22","2026-12-22","2026-12-22"),"Ongoing");
  assert.equal(tripDates("2026-12-22","2026-12-22"),"22 Dec 2026");
});

test("the operating day changes at midnight in Nepal", () => {
  assert.equal(nepalToday(new Date("2026-12-22T18:14:59Z")), "2026-12-22");
  assert.equal(nepalToday(new Date("2026-12-22T18:15:00Z")), "2026-12-23");
});
