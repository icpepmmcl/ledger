import { escapeHtml, type Wallet } from "./accounts.ts";
import { collectionTowardGoal, type Collection } from "./collections.ts";
import { formatAmount } from "./money.ts";
import { longDate } from "./transaction-calendar.ts";
import type { Transaction } from "./transaction-history.ts";
import { toCents, walletChanges } from "./wallet-history.ts";

export type FinancialReport = {
  from: string;
  to: string;
  /** Money held before the first day, shown as the treasury from the last report. */
  opening: number;
  /** Each flagged transaction in a line becomes a footnote. */
  events: { label: string; outflow: number; inflow: number; flags: { title: string; cents: number; note: string }[] }[];
  /** Opening balance plus inflows, less outflows. */
  trail: number;
  /** Every wallet with what the ledger says it holds. */
  wallets: { id: string; label: string; closing: number }[];
  total: number;
  /** Ongoing collections that have not reached their goal. */
  statuses: { label: string; paid: number; goal: number }[];
};

// Every figure is in centavos. Voided entries are left out; transfers only move money between wallets.
export function buildReport(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
  collections: readonly Collection[],
  from: string,
  to: string,
): FinancialReport {
  const upTo = transactions.filter((transaction) => !transaction.void && transaction.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
  const balances = new Map<string, number>();
  for (const change of upTo.flatMap(walletChanges)) {
    balances.set(change.walletId, (balances.get(change.walletId) ?? 0) + change.cents);
  }
  const opening = upTo.filter((transaction) => transaction.date < from).flatMap(walletChanges)
    .reduce((total, change) => total + change.cents, 0);

  // One line per collection, and one per title for everything else.
  const events = new Map<string, FinancialReport["events"][number]>();
  for (const transaction of upTo) {
    if (transaction.date < from || transaction.type === "transfer") continue;
    const collection = collections.find((entry) => entry.id === transaction.collectionId);
    const key = collection ? `collection:${collection.id}` : transaction.description.trim().toLocaleLowerCase();
    const event = events.get(key) ?? { label: collection?.title ?? transaction.description.trim(), outflow: 0, inflow: 0, flags: [] };
    if (transaction.flag) event.flags.push({ title: transaction.description, cents: toCents(transaction.amount), note: transaction.flag });
    event[transaction.type === "income" ? "inflow" : "outflow"] += toCents(transaction.amount);
    events.set(key, event);
  }
  const lines = [...events.values()];

  const held = wallets.map((wallet) => ({ id: wallet.id, label: `${wallet.position} ${wallet.type}`, closing: balances.get(wallet.id) ?? 0 }));
  return {
    from, to, opening,
    events: lines,
    trail: lines.reduce((total, line) => total + line.inflow - line.outflow, opening),
    wallets: held,
    total: held.reduce((total, wallet) => total + wallet.closing, 0),
    statuses: collections.flatMap((collection) => {
      if (collection.archived || collection.target === null) return [];
      const goal = toCents(collection.target);
      const paid = toCents(collectionTowardGoal(collection, upTo));
      return paid > 0 && paid < goal ? [{ label: collection.title, paid, goal }] : [];
    }),
  };
}

export type ReportDetails = {
  /** When the figures were taken, such as "10:30 PM | DECEMBER 3, 2026". */
  asOf: string;
  preparedBy: string;
  note: string;
  audited: boolean;
  /** Money actually counted, in centavos, by wallet ID. A wallet left out shows the ledger balance. */
  counted?: ReadonlyMap<string, number>;
};

export type ReportAssets = { qr: string; watermark: string };

export const LEDGER_URL = "icpepmmcl.github.io/ledger/";
const ROWS_PER_PAGE = 14;
const ROW_HEIGHT = 68;

const amount = (cents: number): string => `${cents < 0 ? "−" : ""}PHP ${formatAmount(Math.abs(cents) / 100)}`;

// Shown above a figure only when the count and the ledger disagree.
function difference(cents: number): string {
  return cents ? `<small>${cents < 0 ? "−" : "+"}PHP ${formatAmount(Math.abs(cents) / 100)} from ledger</small>` : "";
}

// The two headline figures are as large as their box allows.
function headline(label: string, cents: number, off = 0): string {
  const value = amount(cents);
  return `<div class="print-report__total">
        <span>${label}</span>
        <strong style="font-size: ${Math.min(96, Math.floor(940 / value.length))}px">${value}</strong>
        ${difference(off)}
      </div>`;
}

// A tall report is one page that grows downward to hold every line; otherwise it is split into squares.
export function renderReport(report: FinancialReport, details: ReportDetails, assets: ReportAssets, tall = false): string {
  const rows = [
    ...(report.opening ? [{ label: "Treasury from last report", outflow: 0, inflow: report.opening, flags: [] }] : []),
    ...report.events,
  ];
  const wallets = report.wallets
    .map((wallet) => ({ ...wallet, shown: details.counted?.get(wallet.id) ?? wallet.closing }))
    .filter((wallet) => wallet.shown || wallet.closing);
  const total = wallets.reduce((sum, wallet) => sum + wallet.shown, 0);
  // Every wallet figure gets the same width, so each PHP starts in the same place.
  const figure = (cents: number): string => formatAmount(cents / 100);
  const digits = Math.max(1, ...wallets.map((wallet) => figure(wallet.shown).length));
  const pages: typeof rows[] = [];
  const perPage = tall ? Math.max(rows.length, 1) : ROWS_PER_PAGE;
  for (let start = 0; start < Math.max(rows.length, 1); start += perPage) pages.push(rows.slice(start, start + perPage));

  const note = details.note.trim();
  const box = note || report.statuses.length ? `
      <div class="print-report__cards">
        ${note ? `<section class="print-report__note"><h2>Note</h2><p>${escapeHtml(note)}</p></section>` : ""}
        ${report.statuses.slice(0, 4).map((status) => `
          <section class="print-report__status">
            <h3>${escapeHtml(status.label)}</h3>
            <p><strong>PHP ${formatAmount(status.paid / 100)}</strong> of ${formatAmount(status.goal / 100)} paid</p>
            <div class="print-report__progress"><span style="width: ${Math.round(status.paid / status.goal * 100)}%"></span></div>
          </section>`).join("")}
      </div>` : "";

  // Footnotes are numbered with asterisks in the order their lines appear.
  let marked = 0;
  return pages.map((rows, index) => {
    const page = rows.map((row) => ({ ...row, footnotes: row.flags.map((flag) => ({ ...flag, mark: "*".repeat(++marked) })) }));
    const footnotes = page.flatMap((row) => row.footnotes);
    // Footnotes and extra wallets take room from the table.
    // On a tall page the rows keep their size and the page grows instead.
    const height = Math.max(480, 960 - footnotes.length * 52 - Math.max(0, wallets.length - 3) * 100, tall ? page.length * ROW_HEIGHT : 0);
    return `
    <article class="print-report__page${tall ? " print-report__page--tall" : ""}">
      <img class="print-report__watermark" src="${escapeHtml(assets.watermark)}" alt="" />
      <div class="print-report__main">
        <h1>Relevant events as of<br />${longDate(report.from)} to ${longDate(report.to)}</h1>
        <table style="--rows: ${Math.max(page.length, 9)}; --body: ${height}px">
          <thead><tr><th>Event</th><th>Outflow</th><th>Inflow</th></tr></thead>
          <tbody>${page.map((row) => `
            <tr${row.footnotes.length ? ' class="print-report__flagged"' : ""}>
              <td><span>${escapeHtml(row.label)}${row.footnotes.map((note) => ` ${note.mark}`).join("")}</span></td>
              <td class="print-report__out">${row.outflow ? amount(row.outflow) : ""}</td>
              <td class="print-report__in">${row.inflow || !row.outflow ? amount(row.inflow) : ""}</td>
            </tr>`).join("")}
          </tbody>
        </table>
        ${footnotes.length ? `<ul class="print-report__footnotes">${footnotes.map((note) => `
          <li><b>${note.mark}</b><span>${escapeHtml(note.title)} (${amount(note.cents)}): ${escapeHtml(note.note)}</span></li>`).join("")}</ul>` : ""}
        ${pages.length > 1 ? `<p class="print-report__count">Page ${index + 1} of ${pages.length}</p>` : ""}
      </div>
      <div class="print-report__side">
        <header>
          <p class="print-report__heading">Financial status</p>
          <p class="print-report__asof">As of ${escapeHtml(details.asOf)}</p>
          ${details.preparedBy.trim() ? `<p class="print-report__by">Prepared by Finance Team<br /><em>${escapeHtml(details.preparedBy.trim())}</em></p>` : ""}
        </header>
        ${box}
      </div>
      <div class="print-report__link">
        <img src="${escapeHtml(assets.qr)}" alt="" />
        <div>
          <h2>Real-time financial trail</h2>
          <p>Scan the QR code, or go to</p>
          <p class="print-report__url">${LEDGER_URL}</p>
        </div>
      </div>
      <dl class="print-report__wallets" style="--digits: ${digits}">${wallets.map((wallet) => `
        <div><dt>${escapeHtml(wallet.label)}</dt><dd>${difference(wallet.shown - wallet.closing)}<span>PHP</span> <b>${figure(wallet.shown)}</b></dd></div>`).join("")}
      </dl>
      ${headline("Financial trail", report.trail)}
      <p class="print-report__audit${details.audited ? " print-report__audit--done" : ""}">${details.audited ? "Audited" : "Pending audit"}</p>
      ${headline("Total amount in treasury", total, total - report.total)}
    </article>`;
  }).join("");
}

export async function printReport(html: string, title: string): Promise<void> {
  document.querySelector(".print-report")?.remove();
  const page = document.createElement("section");
  page.className = "print-report";
  page.innerHTML = html;
  document.body.append(page);
  // Pictures and fonts must be ready before the print window opens; without them the report is still complete.
  await Promise.all([
    ...[...page.querySelectorAll("img")].map((image) => image.decode().catch(() => undefined)),
    document.fonts.load('1em "Bona Nova SC"'),
    document.fonts.load('1em "Instrument Serif"'),
  ]).catch(() => undefined);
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
