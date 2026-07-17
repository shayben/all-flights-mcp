import assert from "node:assert/strict";
import test from "node:test";
import {
  dateTime,
  durationToMinutes,
  parseAmount,
  parseCurrency,
} from "../src/utils.js";

test("parses provider price representations", () => {
  assert.equal(parseAmount("USD1,234.50"), 1234.5);
  assert.equal(parseAmount("98.20"), 98.2);
  assert.equal(parseCurrency("USD1,234.50"), "USD");
});

test("parses ISO durations", () => {
  assert.equal(durationToMinutes("PT11H35M"), 695);
  assert.equal(durationToMinutes("PT45M"), 45);
});

test("formats Skyscanner date-time objects", () => {
  assert.equal(
    dateTime({ year: 2026, month: 10, day: 24, hour: 9, minute: 5 }),
    "2026-10-24T09:05:00",
  );
});
