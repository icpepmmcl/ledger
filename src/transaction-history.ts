import { escapeHtml } from "./accounts.ts";

export type TransactionEdit = {
  description: string;
  // Amount after this edit, not the adjustment itself.
  amount: number;
  createdAt?: string;
};

export type Transaction = {
  id: string;
  date: string;
  type: "income" | "expense" | "transfer";
  amount: number;
  initialAmount: number;
  description: string;
  category?: string;
  wallet?: string;
  fromWallet?: string;
  toWallet?: string;
  editHistory: TransactionEdit[];
};

export function formatTransactionAmount(type: Transaction["type"], amount: number): string {
  const sign = type === "transfer" ? "⇄" : type === "income" ? "+" : "-";
  return `${sign} ₱${amount.toLocaleString()}`;
}

export function renderTransactionHistory(transaction: Transaction): string {
  if (transaction.editHistory.length === 0) {
    return "";
  }

  const entries = [
    { description: "Initial amount", amount: transaction.initialAmount, createdAt: undefined },
    ...transaction.editHistory.map((edit, index) => {
      const previousAmount = index === 0
        ? transaction.initialAmount
        : transaction.editHistory[index - 1].amount;
      return { ...edit, amount: (Math.round(edit.amount * 100) - Math.round(previousAmount * 100)) / 100 };
    }),
  ];

  return `
    <span class="tx-item__history-line" aria-hidden="true"></span>
    <details class="tx-item__history-dropdown">
      <summary>
        <span>Edit history</span>
        <span class="tx-item__history-count">${entries.length}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </summary>
      <div class="tx-item__history-entries">
        ${entries
          .map(
            (entry, index) => `
              <div class="tx-item__history-entry">
                <span class="tx-item__history-description">
                  ${escapeHtml(entry.description)}
                  ${entry.createdAt ? `<small>${new Date(entry.createdAt).toLocaleString()}</small>` : ""}
                </span>
                <span class="tx-item__history-amount ${transaction.type}">${index === 0 ? "" : entry.amount > 0 ? "+ " : entry.amount < 0 ? "- " : ""}₱${Math.abs(entry.amount).toLocaleString()}</span>
              </div>
            `,
          )
          .join("")}
      </div>
    </details>
  `;
}
