import assert from "node:assert/strict";
import test from "node:test";
import type { Wallet } from "../src/accounts.ts";
import type { Transaction } from "../src/transaction-history.ts";
import { explainBalanceError, firstShortfall } from "../src/wallet-history.ts";

const REFUSED = "This change would make a wallet balance negative or too large in its transaction history.";
const wallets: Wallet[] = [
  { id: "cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 200 },
  { id: "gcash", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 0 },
];
const entry = (id: string, date: string, type: Transaction["type"], amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id, date, type, amount, initialAmount: amount, description: id, editHistory: [],
  ...(type === "transfer" ? {} : { walletId: "cash" }), ...extra,
});
const history = [entry("fees", "2026-09-05", "income", 1000), entry("supplies", "2026-09-10", "expense", 800)];

test("names the wallet and day when an expense is moved before its income", () => {
  assert.equal(
    explainBalanceError(REFUSED, wallets, history, "edit_transaction", { transactionId: "supplies", date: "2026-09-03" }),
    "This would leave Treasurer Cash at −₱800 on September 3, 2026. Check the date and amount, or record any missing income first.",
  );
});

test("explains voids, larger amounts, new entries and transfers", () => {
  const explain = (action: Parameters<typeof explainBalanceError>[3], payload: Record<string, unknown>): string =>
    explainBalanceError(REFUSED, wallets, history, action, payload);
  assert.match(explain("void_transaction", { transactionId: "fees" }), /Cash at −₱800 on September 10/);
  assert.match(explain("edit_transaction", { transactionId: "supplies", amount: 1000.5 }), /Cash at −₱0\.50 on September 10/);
  assert.match(explain("create_transaction", { type: "expense", amount: 1, date: "2026-09-01", walletId: "cash" }), /−₱1 on September 1,/);
  assert.match(explain("create_transaction", { type: "transfer", amount: 5, date: "2026-09-06", walletId: "gcash", toWalletId: "cash" }),
    /Treasurer GCash at −₱5 on September 6/);
});

test("keeps other messages, and refusals it cannot explain", () => {
  assert.equal(explainBalanceError("Enter a reason.", wallets, history, "void_transaction", { transactionId: "fees" }), "Enter a reason.");
  assert.equal(explainBalanceError(REFUSED, wallets, history, "edit_transaction", { transactionId: "supplies", amount: 1 }), REFUSED);
});

test("counts same-day entries in recorded order and ignores voided ones", () => {
  const day = "2026-09-05";
  assert.equal(firstShortfall([entry("in", day, "income", 5), entry("out", day, "expense", 5)]), null);
  assert.deepEqual(firstShortfall([entry("out", day, "expense", 5), entry("in", day, "income", 5)]), { walletId: "cash", date: day, cents: -500 });
  assert.equal(firstShortfall([entry("out", day, "expense", 5, { void: { reason: "x", createdAt: day, createdBy: "a", createdByPosition: "b" } })]), null);
});
