import { escapeHtml, type Wallet } from "./accounts.ts";
import type { Collection } from "./collections.ts";
import { longDate } from "./transaction-calendar.ts";
import type { Transaction } from "./transaction-history.ts";
import { toCents, walletChanges } from "./wallet-history.ts";

type Line = { label: string; cents: number };
type WalletLine = { label: string; opening: number; income: number; expense: number; transfers: number; closing: number };

export type FinancialReport = {
  from: string;
  to: string;
  opening: number;
  initial: number;
  income: Line[];
  expenses: Line[];
  closing: number;
  wallets: WalletLine[];
  collections: { label: string; collected: number; spent: number }[];
  voided: number;
};

const sum = (lines: readonly Line[]): number => lines.reduce((total, line) => total + line.cents, 0);
const isInitial = (transaction: Transaction): boolean => transaction.category?.toLocaleLowerCase() === "initial balance" ||
  (!transaction.category && transaction.description === "Initial balance");

function byCategory(transactions: readonly Transaction[]): Line[] {
  const lines = new Map<string, Line>();
  for (const transaction of transactions) {
    const label = transaction.category?.trim() || "No category";
    const line = lines.get(label.toLocaleLowerCase()) ?? { label, cents: 0 };
    line.cents += toCents(transaction.amount);
    lines.set(label.toLocaleLowerCase(), line);
  }
  return [...lines.values()].sort((a, b) => b.cents - a.cents);
}

// Every figure is in centavos. Voided entries are left out; transfers only move money between wallets.
export function buildReport(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
  collections: readonly Collection[],
  from: string,
  to: string,
): FinancialReport {
  const active = transactions.filter((transaction) => !transaction.void);
  const period = active.filter((transaction) => transaction.date >= from && transaction.date <= to);
  const walletLines = wallets.map((wallet): WalletLine => {
    const line: WalletLine = { label: `${wallet.position} ${wallet.type}`, opening: 0, income: 0, expense: 0, transfers: 0, closing: 0 };
    for (const transaction of active) {
      if (transaction.date > to) continue;
      for (const change of walletChanges(transaction)) {
        if (change.walletId !== wallet.id) continue;
        line.closing += change.cents;
        if (transaction.date < from) line.opening += change.cents;
        else if (transaction.type === "transfer") line.transfers += change.cents;
        else if (transaction.type === "income") line.income += change.cents;
        else line.expense -= change.cents;
      }
    }
    return line;
  }).filter((line) => line.opening || line.income || line.expense || line.transfers || line.closing);
  const income = period.filter((transaction) => transaction.type === "income");
  return {
    from, to,
    opening: walletLines.reduce((total, line) => total + line.opening, 0),
    initial: income.filter(isInitial).reduce((total, transaction) => total + toCents(transaction.amount), 0),
    income: byCategory(income.filter((transaction) => !isInitial(transaction))),
    expenses: byCategory(period.filter((transaction) => transaction.type === "expense")),
    closing: walletLines.reduce((total, line) => total + line.closing, 0),
    wallets: walletLines,
    collections: collections.map((collection) => {
      const linked = period.filter((transaction) => transaction.collectionId === collection.id);
      const total = (type: Transaction["type"]): number => linked.filter((transaction) => transaction.type === type)
        .reduce((value, transaction) => value + toCents(transaction.amount), 0);
      return { label: collection.title, collected: total("income"), spent: total("expense") };
    }).filter((line) => line.collected || line.spent),
    voided: transactions.filter((transaction) => transaction.void && transaction.date >= from && transaction.date <= to).length,
  };
}

function money(cents: number): string {
  return `${cents < 0 ? "−" : ""}₱${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function renderReport(report: FinancialReport, printedOn: string, logo = ""): string {
  const cells = (values: readonly number[]): string => values.map((cents) => `<td>${money(cents)}</td>`).join("");
  const tile = (label: string, cents: number): string => `<div class="print-report__tile"><span>${label}</span><strong>${money(cents)}</strong></div>`;
  const card = (title: string, table: string): string => `<section class="print-report__card"><h2>${title}</h2><table>${table}</table></section>`;
  const categories = (title: string, lines: readonly Line[], empty: string): string => card(title, `
      <tbody>${lines.map((line) => `<tr><td>${escapeHtml(line.label)}</td>${cells([line.cents])}</tr>`).join("") || `<tr><td colspan="2">${empty}</td></tr>`}</tbody>
      <tfoot><tr><td>Total</td>${cells([sum(lines)])}</tr></tfoot>`);
  const notes = [
    report.initial ? "Wallet income includes initial balances." : "",
    report.collections.length ? "Collection amounts are already part of the income and expenses above." : "",
    report.voided ? `${report.voided} voided ${report.voided === 1 ? "entry is" : "entries are"} left out.` : "",
    `Printed on ${longDate(printedOn)}.`,
  ].filter(Boolean).join(" ");
  return `
    <header class="print-report__banner">
      ${logo ? `<img src="${escapeHtml(logo)}" alt="" />` : ""}
      <div class="print-report__title">
        <h1>ICpEP-MMCL Financial Report</h1>
        <p>${longDate(report.from)} to ${longDate(report.to)}</p>
      </div>
      <div class="print-report__closing"><span>Closing balance</span><strong>${money(report.closing)}</strong></div>
    </header>
    <div class="print-report__tiles">
      ${tile("Opening balance", report.opening)}
      ${report.initial ? tile("Initial balances", report.initial) : ""}
      ${tile("Income", sum(report.income))}
      ${tile("Expenses", sum(report.expenses))}
    </div>
    <div class="print-report__columns">
      ${categories("Income", report.income, "No income in this period.")}
      ${categories("Expenses", report.expenses, "No expenses in this period.")}
    </div>
    ${card("Wallets", `
      <thead><tr><th>Wallet</th><th>Opening</th><th>Income</th><th>Expenses</th><th>Transfers</th><th>Closing</th></tr></thead>
      <tbody>${report.wallets.map((line) => `<tr><td>${escapeHtml(line.label)}</td>${cells([line.opening, line.income, line.expense, line.transfers, line.closing])}</tr>`).join("") || '<tr><td colspan="6">No wallet activity.</td></tr>'}</tbody>`)}
    ${report.collections.length ? card("Collections", `
      <thead><tr><th>Collection</th><th>Collected</th><th>Spent</th><th>Net</th></tr></thead>
      <tbody>${report.collections.map((line) => `<tr><td>${escapeHtml(line.label)}</td>${cells([line.collected, line.spent, line.collected - line.spent])}</tr>`).join("")}</tbody>`) : ""}
    <p class="print-report__note">${notes}</p>
    <div class="print-report__signatures"><p>Prepared by</p><p>Audited by</p></div>`;
}

// Planned for Phase 3: nothing in the app opens the report yet.
export async function printReport(html: string, title: string): Promise<void> {
  document.querySelector(".print-report")?.remove();
  const page = document.createElement("section");
  page.className = "print-report";
  page.innerHTML = html;
  document.body.append(page);
  // The logo must be ready before the print window opens; without it the report is still complete.
  await page.querySelector("img")?.decode().catch(() => undefined);
  if (!page.isConnected) return;
  // Browsers suggest the page title as the PDF's filename.
  const previousTitle = document.title;
  document.title = title;
  window.addEventListener("afterprint", () => {
    page.remove();
    document.title = previousTitle;
  }, { once: true });
  window.print();
}
