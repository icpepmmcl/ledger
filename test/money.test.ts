import assert from "node:assert/strict";
import test from "node:test";
import { formatAmount } from "../src/money.ts";

test("shows both centavo digits, or none for whole pesos", () => {
  assert.equal(formatAmount(1234.5), "1,234.50");
  assert.equal(formatAmount(1234), "1,234");
  assert.equal(formatAmount(0), "0");
  assert.equal(formatAmount(0.05), "0.05");
});

test("ignores the rounding noise of adding decimals", () => {
  assert.equal(formatAmount(0.1 + 0.2), "0.30");
  assert.equal(formatAmount(1.1 + 2.2 + 0.7), "4");
});
