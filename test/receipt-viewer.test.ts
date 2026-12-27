import assert from "node:assert/strict";
import test from "node:test";
import { ReceiptCache, receiptTransactions } from "../src/receipt-viewer.ts";
import type { Transaction } from "../src/transaction-history.ts";

const entry = (id: string, date: string, versions: string[] = [], hasReceipt = true): Transaction => ({
  id, date, type: "income", amount: 1, initialAmount: 1, description: id, hasReceipt,
  editHistory: versions.map((receiptVersionId) => ({ kind: "receipt", receiptVersionId, amount: 0, description: "Replaced", createdAt: "2026-12-01T00:00:00Z" })),
});

test("a receipt is fetched once, and again after it is replaced", async () => {
  let loads = 0;
  const cache = new ReceiptCache(async () => ({ blob: new Blob([String(++loads)]), name: "r.png" }));
  await cache.get(entry("a", "2026-12-01"));
  await cache.get(entry("a", "2026-12-01"));
  assert.equal(loads, 1);
  await cache.get(entry("a", "2026-12-01", ["v2"]));
  await cache.get(entry("a", "2026-12-01", ["v2"]), "v2");
  assert.equal(loads, 2);
});

test("a failed receipt request is not cached", async () => {
  let loads = 0;
  const cache = new ReceiptCache(async () => {
    if (++loads === 1) throw new Error("offline");
    return { blob: new Blob(), name: "r.png" };
  });
  await assert.rejects(cache.get(entry("a", "2026-12-01")), /offline/);
  await cache.get(entry("a", "2026-12-01"));
  assert.equal(loads, 2);
});

test("steps through transactions with receipts, newest first", () => {
  const list = receiptTransactions([entry("old", "2026-12-01"), entry("first", "2026-12-02"),
    entry("none", "2026-12-02", [], false), entry("second", "2026-12-02")]);
  assert.deepEqual(list.map((item) => item.id), ["second", "first", "old"]);
});
