import assert from "node:assert/strict";
import test from "node:test";
import type { Wallet } from "../src/accounts.ts";
import type { Collection } from "../src/collections.ts";
import { buildReport, renderReport } from "../src/financial-report.ts";
import { receiptEntries, renderAppendixPage } from "../src/report-appendix.ts";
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

const details = { asOf: "September 30, 2026", preparedBy: "A & B", note: "", audited: false };
const assets = { qr: "qr.svg", watermark: "logo.png" };

test("a report over everything ends at the wallet balances", () => {
  const report = buildReport(wallets, transactions, collections, "2026-08-01", "2026-09-30");
  assert.equal(report.opening, 0);
  assert.deepEqual(report.events, [
    { label: "start", outflow: 0, inflow: 50000, flags: [] },
    { label: "Party, 2026", outflow: 0, inflow: 35000, flags: [] },
    { label: "late", outflow: 10, inflow: 0, flags: [] },
  ]);
  assert.deepEqual(report.wallets.map((line) => line.closing), wallets.map((wallet) => Math.round(wallet.balance * 100)));
  assert.equal(report.trail, 84990);
  assert.equal(report.total, 84990);
});

test("earlier entries become the last report's treasury and transfers are not events", () => {
  const report = buildReport(wallets, transactions, [{ ...collections[0], target: 500 }], "2026-09-01", "2026-09-10");
  assert.equal(report.opening, 50000);
  assert.deepEqual(report.events, [{ label: "Party, 2026", outflow: 0, inflow: 35000, flags: [] }]);
  assert.equal(report.total, 85000);
  assert.deepEqual(report.statuses, [{ label: "Party, 2026", paid: 35000, goal: 50000 }]);
  const html = renderReport(report, details, assets);
  assert.match(html, /September 1, 2026 to September 10, 2026/);
  assert.match(html, /PHP 350<\/strong> of 500 paid/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /Pending audit/);
});

test("flagged transactions become numbered footnotes and counted money shows its difference", () => {
  const marked = transactions.map((item) => item.id === "late" ? { ...item, flag: "Receipt <to follow>" }
    : item.id === "pay" ? { ...item, flag: "Paid late" } : item);
  const report = buildReport(wallets, marked, collections, "2026-09-01", "2026-09-30");
  const html = renderReport(report, { ...details, counted: new Map([["cash", report.wallets[0].closing - 10000]]) }, assets);
  assert.match(html, /Party, 2026 \*<\/span>/);
  assert.match(html, /late \*\*<\/span>/);
  assert.match(html, /pay \(PHP 350\): Paid late/);
  assert.match(html, /Receipt &lt;to follow&gt;/);
  assert.match(html, /−PHP 100 from ledger/);
  assert.match(html, /<span>PHP<\/span> <b>549\.90<\/b>/);
  assert.doesNotMatch(renderReport(report, details, assets), /from ledger/);
});

test("a long report continues on another page", () => {
  const many = Array.from({ length: 20 }, (_, index) => entry(`item ${index}`, "2026-09-02", "income", 1));
  const html = renderReport(buildReport(wallets, many, [], "2026-09-01", "2026-09-10"), details, assets);
  assert.equal(html.match(/<article/g)?.length, 2);
  assert.match(html, /Page 2 of 2/);
  const tall = renderReport(buildReport(wallets, many, [], "2026-09-01", "2026-09-10"), details, assets, true);
  assert.equal(tall.match(/<article/g)!.length, 1);
  assert.equal(tall.match(/<tr/g)!.length, html.match(/<tr/g)!.length - 1);
  assert.doesNotMatch(tall, /Page 1 of/);
});

test("the spreadsheet keeps accents, quotes text and disarms formulas", () => {
  const csv = recordsCsv(transactionsBetween(transactions, "2026-09-02", "2026-09-04"), collections);
  const rows = csv.trimEnd().split("\r\n");
  assert.ok(csv.startsWith("\uFEFFDate,Type,Title"));
  assert.equal(rows.length, 4);
  assert.equal(rows[1], '2026-09-02,Income,pay,Dues,350.00,Treasurer Cash,,,"Party, 2026",Niña,"Paid ""in full""",Yes,Active,,,2026-09-03 00:30,pay');
  assert.match(rows[3], /,'=SUM\(A1\),.*Voided,Typo/);
});

test("the appendix lists the period's receipts oldest first and says when one is missing", () => {
  const all = [...transactions, entry("older", "2026-09-01", "expense", 5, { hasReceipt: true }),
    entry("gone", "2026-09-05", "expense", 5, { hasReceipt: true, void: voided })];
  const entries = receiptEntries(all, "2026-09-01", "2026-09-30");
  assert.deepEqual(entries.map((item) => item.id), ["older", "pay"]);
  const html = renderAppendixPage([{ transaction: { ...entries[0], description: "<b>" }, image: null }], 1, 1);
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /could not be loaded/);
});
