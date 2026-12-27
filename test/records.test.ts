import assert from "node:assert/strict";
import test from "node:test";
import type { Wallet } from "../src/accounts.ts";
import type { Collection } from "../src/collections.ts";
import { buildReport, renderReport } from "../src/financial-report.ts";
import { recordsCsv, transactionsBetween } from "../src/records-export.ts";
import type { Transaction } from "../src/transaction-history.ts";

const wallets: Wallet[] = [
  { id: "cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 649.9 },
  { id: "gcash", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 200 },
];
const collections: Collection[] = [{ id: "party", title: "Party, 2026", target: null, archived: false, editHistory: [],
  members: [{ id: "m1", name: "Niña", goal: null }] }];
const voided = { reason: "Typo", createdAt: "2026-09-02T00:00:00Z", createdBy: "x", createdByPosition: "Auditor" };
const entry = (id: string, date: string, type: Transaction["type"], amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id, date, type, amount, initialAmount: amount, description: id, editHistory: [],
  ...(type === "transfer" ? { fromWalletId: "cash", toWalletId: "gcash", fromWallet: "Treasurer Cash", toWallet: "Treasurer GCash" }
    : { walletId: "cash", wallet: "Treasurer Cash" }), ...extra,
});
const transactions = [
  entry("start", "2026-08-01", "income", 500, { category: "Initial balance" }),
  entry("late", "2026-09-20", "expense", 0.1, { category: "Fees" }),
  entry("pay", "2026-09-02", "income", 350, { category: "Dues", collectionId: "party", collectionMemberId: "m1",
    note: 'Paid "in full"', createdAt: "2026-09-02T16:30:00Z", hasReceipt: true }),
  entry("move", "2026-09-03", "transfer", 200),
  entry("=SUM(A1)", "2026-09-04", "expense", 99, { void: voided }),
];

test("a report over everything closes at the wallet balances", () => {
  const report = buildReport(wallets, transactions, collections, "2026-08-01", "2026-09-30");
  assert.equal(report.opening, 0);
  assert.equal(report.initial, 50000);
  assert.deepEqual(report.income, [{ label: "Dues", cents: 35000 }]);
  assert.deepEqual(report.expenses, [{ label: "Fees", cents: 10 }]);
  assert.deepEqual(report.wallets.map((line) => line.closing), wallets.map((wallet) => Math.round(wallet.balance * 100)));
  assert.equal(report.closing, 84990);
  assert.equal(report.voided, 1);
});

test("earlier entries become the opening balance and transfers stay out of income", () => {
  const report = buildReport(wallets, transactions, collections, "2026-09-01", "2026-09-10");
  assert.equal(report.opening, 50000);
  assert.equal(report.initial, 0);
  assert.equal(report.closing, 85000);
  assert.deepEqual(report.wallets.map((line) => line.transfers), [-20000, 20000]);
  assert.deepEqual(report.collections, [{ label: "Party, 2026", collected: 35000, spent: 0 }]);
  assert.match(renderReport(report, "2026-09-30"), /September 1, 2026 to September 10, 2026/);
});

test("the spreadsheet keeps accents, quotes text and disarms formulas", () => {
  const csv = recordsCsv(transactionsBetween(transactions, "2026-09-02", "2026-09-04"), collections);
  const rows = csv.trimEnd().split("\r\n");
  assert.ok(csv.startsWith("\uFEFFDate,Type,Title"));
  assert.equal(rows.length, 4);
  assert.equal(rows[1], '2026-09-02,Income,pay,Dues,350.00,Treasurer Cash,,,"Party, 2026",Niña,"Paid ""in full""",Yes,Active,,,2026-09-03 00:30,pay');
  assert.match(rows[3], /,'=SUM\(A1\),.*Voided,Typo/);
});
