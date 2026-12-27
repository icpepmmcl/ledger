import assert from "node:assert/strict";
import test from "node:test";
import type { LedgerSnapshot } from "../src/ledger-api.ts";
import { snapshotAsOf } from "../src/past-view.ts";
import type { Transaction } from "../src/transaction-history.ts";

const entry = (id: string, date: string, type: Transaction["type"], amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id, date, type, amount, initialAmount: amount, description: id, editHistory: [],
  ...(type === "transfer" ? { fromWalletId: "cash", toWalletId: "gcash" } : { walletId: "cash" }), ...extra,
});
const live: LedgerSnapshot = {
  canWrite: true, voidEnabled: true,
  wallets: [
    { id: "cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 0, inactive: true },
    { id: "gcash", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 300.1 },
  ],
  collections: ["early", "late"].map((id) => ({ id, title: id, target: null, editHistory: [] })),
  transactions: [
    entry("start", "2026-08-01", "income", 300.1),
    entry("paid", "2026-08-05", "income", 0.2, { collectionId: "early" }),
    entry("mistake", "2026-08-20", "income", 999, { void: { reason: "x", createdAt: "", createdBy: "", createdByPosition: "" } }),
    entry("spent", "2026-08-21", "expense", 0.2, { collectionId: "late" }),
    entry("move", "2026-08-22", "transfer", 300.1),
  ],
};

test("a past date undoes everything after it, to the centavo", () => {
  const past = snapshotAsOf(live, "2026-08-05");
  assert.deepEqual(past.transactions.map((item) => item.id), ["start", "paid"]);
  // The closed wallet is back with its money; the one that had not been used yet is not shown.
  assert.deepEqual(past.wallets, [{ id: "cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 300.3 }]);
  assert.deepEqual(past.collections?.map((item) => item.id), ["early"]);
  assert.equal(past.canWrite, false);
});

test("the day itself counts, and the live ledger is left alone", () => {
  const before = structuredClone(live);
  const past = snapshotAsOf(live, "2026-08-22");
  assert.deepEqual(past.wallets, live.wallets);
  assert.equal(past.transactions.length, 5);
  assert.deepEqual(snapshotAsOf(live, "2026-07-31").wallets, []);
  assert.deepEqual(live, before);
});
