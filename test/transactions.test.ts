import assert from "node:assert/strict";
import test from "node:test";
import type { Wallet } from "../src/accounts.ts";
import type { Transaction } from "../src/transaction-history.ts";
import { createInitialBalanceTransactions, createTransaction, editTransaction, editTransactionCategory, editTransactionDate, editTransactionTitle, expenseTransactionWallets, transactionCategories, transactionWallets, type TransactionInput } from "../src/transactions.ts";

const wallets: Wallet[] = [
  { id: "1", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 100 },
  { id: "2", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 0 },
  { id: "3", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 50 },
  { id: "4", name: "Secretary Cash", position: "Secretary", type: "Cash", balance: 0 },
];
const transactions: Transaction[] = [{
  id: "old", date: "2026-12-20", type: "income", amount: 5, initialAmount: 5,
  description: "Dues", category: "Dues", wallet: "Treasurer Cash", editHistory: [],
}];
const input: TransactionInput = {
  id: "new", date: "2026-12-21", type: "income", description: "  Payment  ", amount: 10.25,
  category: " dues ", walletId: "1", toWalletId: "",
};

test("records an initial income per non-zero wallet without changing balances", () => {
  const accountWallets = [
    { ...wallets[0], balance: 100.25 },
    { ...wallets[1], balance: 50 },
  ];
  const result = createInitialBalanceTransactions(accountWallets, "2026-12-23");
  assert.equal(result.length, 2);
  assert.notEqual(result[0].id, result[1].id);
  assert.deepEqual(result.map(({ id: _id, ...transaction }) => transaction), [
    { date: "2026-12-23", type: "income", amount: 100.25, initialAmount: 100.25, description: "Initial balance", wallet: "Treasurer Cash", editHistory: [] },
    { date: "2026-12-23", type: "income", amount: 50, initialAmount: 50, description: "Initial balance", wallet: "Treasurer GCash", editHistory: [] },
  ]);
  assert.deepEqual(accountWallets.map((wallet) => wallet.balance), [100.25, 50]);
  assert.deepEqual(createInitialBalanceTransactions([wallets[1]], "2026-12-23"), []);
  assert.equal(createInitialBalanceTransactions(wallets.slice(0, 2), "2026-12-23").length, 1);
});

test("only offers expense wallets with enough positive balance", () => {
  assert.deepEqual(expenseTransactionWallets(wallets, 50).map((wallet) => wallet.id), ["1", "3"]);
  assert.deepEqual(expenseTransactionWallets(wallets, 100).map((wallet) => wallet.id), ["1"]);
  assert.deepEqual(expenseTransactionWallets(wallets, 100.01), []);
  assert.deepEqual(expenseTransactionWallets(wallets, 0).map((wallet) => wallet.id), ["1", "3"]);
});

test("counts only active wallets on visible accounts for transaction choices", () => {
  assert.equal(transactionWallets([]).length, 0);
  assert.equal(transactionWallets([wallets[0]]).length, 1);
  assert.equal(transactionWallets(wallets.slice(0, 2)).length, 2);
  assert.equal(transactionWallets([wallets[0], wallets[2]]).length, 2);
  assert.equal(transactionWallets([wallets[0], { ...wallets[1], inactive: true }, wallets[3]]).length, 1);
});

test("does not offer inactive wallets after an account is recreated", () => {
  const recreated = [wallets[0], { ...wallets[1], inactive: true }];
  assert.deepEqual(transactionWallets(recreated).map((wallet) => wallet.id), ["1"]);
  assert.ok(createTransaction(recreated, transactions, { ...input, walletId: "2" }).error);
});

test("creates income and expense with category reuse and updated wallet balances", () => {
  const income = createTransaction(wallets, transactions, input);
  assert.equal(income.transaction?.description, "Payment");
  assert.equal(income.transaction?.category, "Dues");
  assert.equal(income.transaction?.date, "2026-12-21");
  assert.equal(income.wallets?.[0].balance, 110.25);
  const expense = createTransaction(wallets, transactions, { ...input, type: "expense", category: " New category " });
  assert.equal(expense.transaction?.category, "New category");
  assert.equal(expense.wallets?.[0].balance, 89.75);
  assert.deepEqual(transactionCategories([...transactions, expense.transaction!]), ["Dues", "New category"]);
  assert.equal(wallets[0].balance, 100);
});

test("transfers between wallets in one account and across accounts", () => {
  for (const destination of ["2", "3"]) {
    const result = createTransaction(wallets, transactions, { ...input, type: "transfer", toWalletId: destination });
    assert.equal(result.wallets?.[0].balance, 89.75);
    assert.equal(result.wallets?.find((wallet) => wallet.id === destination)?.balance, destination === "2" ? 10.25 : 60.25);
    assert.equal(result.transaction?.fromWallet, "Treasurer Cash");
    assert.equal(result.transaction?.toWallet, wallets.find((wallet) => wallet.id === destination)?.name);
    assert.equal(result.transaction?.category, undefined);
  }
});

test("rejects expenses and transfers that exceed the source balance", () => {
  for (const type of ["expense", "transfer"] as const) {
    const overdraft = createTransaction(wallets, transactions, { ...input, type, amount: 100.01, toWalletId: "2" });
    assert.equal(overdraft.error, "The selected wallet does not have enough funds.");
    const exact = createTransaction(wallets, transactions, { ...input, type, amount: 100, toWalletId: "2" });
    assert.equal(exact.wallets?.[0].balance, 0);
  }
});

test("edits income and expense totals while preserving original and previous edits", () => {
  for (const type of ["income", "expense"] as const) {
    const created = createTransaction(wallets, transactions, { ...input, type, amount: 10 });
    const edited = editTransaction(created.wallets!, created.transaction!, 20, "  Corrected receipt  ");
    assert.equal(edited.wallets?.[0].balance, type === "income" ? 120 : 80);
    assert.equal(edited.transaction?.amount, 20);
    assert.equal(edited.transaction?.initialAmount, 10);
    assert.equal(edited.transaction?.editHistory[0].description, "Corrected receipt");
    assert.ok(edited.transaction?.editHistory[0].createdAt);
    assert.deepEqual(edited.transaction?.editHistory.map((edit) => edit.amount), [20]);
    assert.equal(created.transaction?.editHistory.length, 0);
    assert.equal(wallets[0].balance, 100);
  }
});

test("edits transfer totals in both wallets", () => {
  const created = createTransaction(wallets, transactions, { ...input, type: "transfer", amount: 10, toWalletId: "2" });
  const edited = editTransaction(created.wallets!, created.transaction!, 25, "Correction");
  assert.deepEqual(edited.wallets?.slice(0, 2).map((wallet) => wallet.balance), [75, 25]);
  const reduced = editTransaction(edited.wallets!, edited.transaction!, 5, "Correction");
  assert.deepEqual(reduced.wallets?.slice(0, 2).map((wallet) => wallet.balance), [95, 5]);
});

test("rejects invalid edits and corrections that would overdraw either wallet", () => {
  const transfer = createTransaction(wallets, transactions, { ...input, type: "transfer", amount: 10, toWalletId: "2" });
  assert.ok(editTransaction(transfer.wallets!, transfer.transaction!, 101, "Too much").error);
  const spent = transfer.wallets!.map((wallet) => wallet.id === "2" ? { ...wallet, balance: 5 } : wallet);
  assert.ok(editTransaction(spent, transfer.transaction!, 4, "Correction").error);
  const income = createTransaction(wallets, transactions, { ...input, type: "income", amount: 10 });
  const incomeSpent = income.wallets!.map((wallet) => wallet.id === "1" ? { ...wallet, balance: 5 } : wallet);
  assert.ok(editTransaction(incomeSpent, income.transaction!, 4, "Correction").error);
  for (const amount of [0, -1, NaN, 0.001, 1.001, 100_000_000_000_000]) {
    assert.ok(editTransaction(transfer.wallets!, transfer.transaction!, amount, "Correction").error);
  }
  assert.ok(editTransaction(transfer.wallets!, transfer.transaction!, 5, "  ").error);
  assert.ok(editTransaction([wallets[0]], transfer.transaction!, 5, "Missing wallet").error);
  assert.equal(transfer.transaction?.editHistory.length, 0);
});

test("rejects unchanged and zero totals without adding history", () => {
  const created = createTransaction(wallets, transactions, { ...input, amount: 10 });
  assert.equal(editTransaction(created.wallets!, created.transaction!, 10, "No change").error,
    "Enter a total different from the current amount.");
  assert.equal(created.transaction?.editHistory.length, 0);
  assert.equal(editTransaction(created.wallets!, created.transaction!, 0, "Correction").error,
    "Enter a total greater than zero with at most two decimal places.");
  assert.equal(created.transaction?.editHistory.length, 0);
});

test("reactivates a historical wallet when a correction restores its balance", () => {
  const historical: Transaction = { ...transactions[0], amount: 0 };
  const inactive: Wallet = { ...wallets[0], balance: 0, inactive: true };
  const result = editTransaction([inactive], historical, 5, "Restored");
  assert.equal(result.wallets?.[0].balance, 5);
  assert.equal(result.wallets?.[0].inactive, undefined);
});

test("allows transactions without categories and edits categories with history", () => {
  const created = createTransaction(wallets, transactions, { ...input, category: " " });
  assert.equal(created.transaction?.category, undefined);

  const categorized = editTransactionCategory(created.transaction!, "Dues", "Corrected classification");
  assert.equal(categorized.transaction?.category, "Dues");
  assert.equal(categorized.transaction?.editHistory[0].kind, "category");
  assert.equal(categorized.transaction?.editHistory[0].category, "Dues");

  const removed = editTransactionCategory(categorized.transaction!, "", "No category applies");
  assert.equal(removed.transaction?.category, undefined);
  assert.equal(removed.transaction?.editHistory[1].category, null);
});

test("moves transactions to a valid date with history and rejects invalid dates", () => {
  const created = createTransaction(wallets, transactions, input);
  const moved = editTransactionDate(created.transaction!, "2026-08-05", "Recorded late", "2026-08-01", "2026-12-31");
  assert.equal(moved.transaction?.date, "2026-08-05");
  assert.equal(moved.transaction?.amount, created.transaction?.amount);
  assert.equal(moved.transaction?.editHistory[0].kind, "date");
  assert.equal(moved.transaction?.editHistory[0].dateValue, "2026-08-05");
  assert.equal(moved.transaction?.editHistory[0].description, "Recorded late");

  const same = created.transaction!.date;
  assert.match(editTransactionDate(created.transaction!, same, "Reason", "2026-08-01", "2026-12-31").error!, /different/);
  assert.match(editTransactionDate(created.transaction!, "2026-07-31", "Reason", "2026-08-01", "2026-12-31").error!, /between/);
  assert.match(editTransactionDate(created.transaction!, "2027-01-01", "Reason", "2026-08-01", "2026-12-31").error!, /between/);
  assert.match(editTransactionDate(created.transaction!, "2026-02-30", "Reason", "2026-08-01", "2026-12-31").error!, /valid/);
  assert.match(editTransactionDate(created.transaction!, "2026-08-05", " ", "2026-08-01", "2026-12-31").error!, /reason/);
});

test("renames transactions with history and rejects empty or unchanged titles", () => {
  const created = createTransaction(wallets, transactions, input);
  const renamed = editTransactionTitle(created.transaction!, "  Membership fees  ", "Clearer title");
  assert.equal(renamed.transaction?.description, "Membership fees");
  assert.equal(renamed.transaction?.amount, created.transaction?.amount);
  assert.equal(renamed.transaction?.editHistory[0].kind, "title");
  assert.equal(renamed.transaction?.editHistory[0].titleValue, "Membership fees");
  assert.equal(renamed.transaction?.editHistory[0].description, "Clearer title");
  assert.match(editTransactionTitle(created.transaction!, "   ", "Reason").error!, /title/);
  assert.match(editTransactionTitle(created.transaction!, input.description, "Reason").error!, /different/);
  assert.match(editTransactionTitle(created.transaction!, "Membership fees", " ").error!, /reason/);
  assert.match(editTransactionTitle(created.transaction!, "x".repeat(201), "Reason").error!, /200/);
});

test("rejects invalid entries and only offers wallets belonging to visible cards", () => {
  assert.deepEqual(transactionWallets(wallets).map((wallet) => wallet.id), ["1", "2", "3"]);
  for (const invalid of [
    { description: "   " }, { amount: 0 }, { amount: NaN }, { amount: 1.001 },
    { walletId: "4" }, { walletId: "missing" },
    { type: "transfer" as const, toWalletId: "1" },
    { type: "transfer" as const, toWalletId: "missing" },
  ]) {
    assert.ok(createTransaction(wallets, transactions, { ...input, ...invalid }).error);
  }
});
