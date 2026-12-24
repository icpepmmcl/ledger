import assert from "node:assert/strict";
import test from "node:test";
import type { Wallet } from "../src/accounts.ts";
import { monthIndex } from "../src/transaction-calendar.ts";
import type { Transaction } from "../src/transaction-history.ts";
import { matchesTransactionSearch, matchingSearchMonths } from "../src/transaction-search.ts";

const today = new Date(2026, 11, 23);
const wallets: Wallet[] = [
  { id: "1", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 100 },
  { id: "2", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 50 },
];
const positions = wallets.map((wallet) => wallet.position);
const transactions: Transaction[] = [
  { id: "1", date: "2026-09-10", type: "income", amount: 20, initialAmount: 10,
    description: "Member dues", category: "Membership", wallet: "Treasurer Cash",
    editHistory: [{ description: "Correction", amount: 20 }] },
  { id: "2", date: "2026-11-05", type: "transfer", amount: 5, initialAmount: 5,
    description: "Move dues", fromWallet: "Treasurer Cash", toWallet: "Auditor Cash", editHistory: [] },
  { id: "3", date: "2026-07-01", type: "income", amount: 15, initialAmount: 15,
    description: "Old dues", wallet: "Treasurer Cash", editHistory: [] },
  { id: "4", date: "2027-01-01", type: "income", amount: 10, initialAmount: 10,
    description: "Future dues", wallet: "Treasurer Cash", editHistory: [] },
];
const september = monthIndex(new Date(2026, 8, 1));
const november = monthIndex(new Date(2026, 10, 1));
const july = monthIndex(new Date(2026, 6, 1));

function search(term: string, selected = positions, types: string[] = []): number[] {
  return matchingSearchMonths(transactions, wallets, positions, new Set(selected), new Set(types), term, today);
}

test("searches case-insensitively across months and respects calendar bounds", () => {
  assert.deepEqual(search("DUES"), [july, september, november]);
  assert.deepEqual(search("September 10, 2026"), [september]);
  assert.deepEqual(search("missing"), []);
});

test("combines account and type filters, including both sides of transfers", () => {
  assert.deepEqual(search("dues", ["Auditor"]), [november]);
  assert.deepEqual(search("dues", ["Treasurer"], ["income"]), [july, september]);
  assert.deepEqual(search("dues", [], ["transfer"]), []);
});

test("matches category, wallet, and edit history text", () => {
  assert.deepEqual(search("membership"), [september]);
  assert.deepEqual(search("auditor cash"), [november]);
  assert.deepEqual(search("correction"), [september]);
  assert.deepEqual(search("initial amount"), [september]);
  assert.deepEqual(search("+ ₱10"), [september]);
  assert.equal(matchesTransactionSearch(transactions[0], "Initial amount"), true);
});

test("finds voided transactions by their status, reason, and officer", () => {
  const voided: Transaction = {
    ...transactions[0], void: {
      reason: "Duplicate entry", createdBy: "user-1", createdByPosition: "Auditor", createdAt: "2026-12-24T00:00:00Z",
    },
  };
  assert.equal(matchesTransactionSearch(voided, "voided"), true);
  assert.equal(matchesTransactionSearch(voided, "duplicate entry"), true);
  assert.equal(matchesTransactionSearch(voided, "auditor"), true);
});
test("includes zero-balance account history when all visible accounts are selected", () => {
  const withHidden = wallets.map((wallet) => wallet.position === "Treasurer" ? { ...wallet, balance: 0 } : wallet);
  assert.deepEqual(matchingSearchMonths(transactions, withHidden, ["Auditor"], new Set(["Auditor"]), new Set(), "member dues", today), [september]);
  assert.deepEqual(matchingSearchMonths(transactions, withHidden, [], new Set(), new Set(), "member dues", today), [september]);
});
