import assert from "node:assert/strict";
import test from "node:test";
import type { Wallet } from "../src/accounts.ts";
import type { Transaction } from "../src/transaction-history.ts";
import { createInitialBalanceTransactions, createTransaction, expenseTransactionWallets, transactionCategories, transactionWallets, type TransactionInput } from "../src/transactions.ts";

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

test("rejects invalid entries and only offers wallets belonging to visible cards", () => {
  assert.deepEqual(transactionWallets(wallets).map((wallet) => wallet.id), ["1", "2", "3"]);
  for (const invalid of [
    { description: "   " }, { amount: 0 }, { amount: NaN }, { amount: 1.001 },
    { category: " " }, { walletId: "4" }, { walletId: "missing" },
    { type: "transfer" as const, toWalletId: "1" },
    { type: "transfer" as const, toWalletId: "missing" },
  ]) {
    assert.ok(createTransaction(wallets, transactions, { ...input, ...invalid }).error);
  }
});
