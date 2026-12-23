import assert from "node:assert/strict";
import test from "node:test";
import {
  formatTransactionAmount,
  renderTransactionHistory,
  type Transaction,
} from "../src/transaction-history.ts";

const transaction: Transaction = {
  id: "1",
  date: "2026-12-20",
  type: "income",
  amount: 5500,
  initialAmount: 5000,
  description: "Dues",
  editHistory: [{ description: "Additional dues", amount: 5500 }],
};

function historyAmounts(history: string): string[] {
  return [...history.matchAll(/class="tx-item__history-amount [^"]+">([^<]+)</g)]
    .map((match) => match[1]);
}

test("shows the initial amount and adjustment while keeping the card total", () => {
  assert.deepEqual(historyAmounts(renderTransactionHistory(transaction)), [
    `₱${(5000).toLocaleString()}`,
    `+ ₱${(500).toLocaleString()}`,
  ]);
  assert.equal(formatTransactionAmount(transaction.type, transaction.amount), `+ ₱${(5500).toLocaleString()}`);
});

test("calculates each increase, decrease, and unchanged edit from the previous total", () => {
  const history = renderTransactionHistory({
    ...transaction,
    type: "expense",
    amount: 5250,
    editHistory: [
      { description: "Increase", amount: 5500 },
      { description: "Decrease", amount: 5250 },
      { description: "Description only", amount: 5250 },
    ],
  });
  assert.deepEqual(historyAmounts(history), [
    `₱${(5000).toLocaleString()}`,
    `+ ₱${(500).toLocaleString()}`,
    `- ₱${(250).toLocaleString()}`,
    "₱0",
  ]);
});

test("does not display history when there are no edits", () => {
  assert.equal(renderTransactionHistory({ ...transaction, editHistory: [] }), "");
});

test("escapes edit reasons and computes decimal changes in cents", () => {
  const history = renderTransactionHistory({
    ...transaction,
    initialAmount: 0.1,
    amount: 0.3,
    editHistory: [{ description: "<img onerror=alert(1)>", amount: 0.3 }],
  });
  assert.ok(history.includes("&lt;img onerror=alert(1)&gt;"));
  assert.ok(!history.includes("<img"));
  assert.deepEqual(historyAmounts(history), ["₱0.1", "+ ₱0.2"]);
});
