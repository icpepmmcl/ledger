import { visibleAccountPositions, type Wallet } from "./accounts.ts";
import type { Transaction } from "./transaction-history.ts";

export type TransactionInput = {
  id: string;
  date: string;
  type: Transaction["type"];
  description: string;
  amount: number;
  category: string;
  walletId: string;
  toWalletId: string;
  note?: string;
};

export function transactionWallets(wallets: readonly Wallet[]): Wallet[] {
  const positions = new Set(visibleAccountPositions(wallets));
  return wallets.filter((wallet) => positions.has(wallet.position) && !wallet.inactive);
}

export function expenseTransactionWallets(wallets: readonly Wallet[], amount: number): Wallet[] {
  const amountCents = Math.round(amount * 100);
  const hasValidAmount = Number.isFinite(amount) && amount > 0 && Number.isSafeInteger(amountCents);
  return transactionWallets(wallets).filter((wallet) => {
    const balanceCents = Math.round(wallet.balance * 100);
    return balanceCents > 0 && (!hasValidAmount || balanceCents >= amountCents);
  });
}

export function transactionCategories(transactions: readonly Transaction[]): string[] {
  const categories = new Map<string, string>();
  for (const transaction of transactions) {
    const category = transaction.category?.trim();
    if (category && !categories.has(category.toLocaleLowerCase())) {
      categories.set(category.toLocaleLowerCase(), category);
    }
  }
  return [...categories.values()].sort((a, b) => a.localeCompare(b));
}

export function createInitialBalanceTransactions(wallets: readonly Wallet[], date: string): Transaction[] {
  return wallets.filter((wallet) => wallet.balance > 0).map((wallet) => ({
    id: crypto.randomUUID(),
    date,
    type: "income",
    amount: wallet.balance,
    initialAmount: wallet.balance,
    description: "Initial balance",
    wallet: wallet.name,
    editHistory: [],
  }));
}

export function editTransaction(
  wallets: readonly Wallet[],
  transaction: Transaction,
  amount: number,
  reason: string,
): { wallets: Wallet[]; transaction: Transaction; error?: never } | { error: string; wallets?: never; transaction?: never } {
  if (transaction.void) return { error: "Voided transactions cannot be edited." };
  const description = reason.trim();
  if (!description) return { error: "Enter a reason for the edit." };
  const cents = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount <= 0 || cents === 0 || !Number.isSafeInteger(cents) ||
      Math.abs(amount * 100 - cents) > 0.000001) {
    return { error: "Enter a total greater than zero with at most two decimal places." };
  }
  const previousCents = Math.round(transaction.amount * 100);
  if (!Number.isSafeInteger(previousCents)) return { error: "The transaction amount is invalid." };
  if (cents === previousCents) return { error: "Enter a total different from the current amount." };
  const sourceName = transaction.type === "transfer" ? transaction.fromWallet : transaction.wallet;
  const sourceId = transaction.type === "transfer" ? transaction.fromWalletId : transaction.walletId;
  const source = wallets.find((wallet) => sourceId ? wallet.id === sourceId : wallet.name === sourceName);
  const destination = transaction.type === "transfer"
    ? wallets.find((wallet) => transaction.toWalletId ? wallet.id === transaction.toWalletId : wallet.name === transaction.toWallet)
    : undefined;
  if (!source || (transaction.type === "transfer" && (!destination || destination.id === source.id))) {
    return { error: "The transaction wallets could not be found." };
  }
  const change = cents - previousCents;
  const sourceBalance = Math.round(source.balance * 100) + (transaction.type === "income" ? change : -change);
  const destinationBalance = destination ? Math.round(destination.balance * 100) + change : 0;
  if (sourceBalance < 0 || destinationBalance < 0) {
    return { error: "This edit would leave a wallet without enough funds." };
  }
  if (!Number.isSafeInteger(sourceBalance) || !Number.isSafeInteger(destinationBalance)) {
    return { error: "The resulting wallet balance is too large." };
  }
  const updatedWallets = wallets.map((wallet) => {
    const balance = wallet.id === source.id ? sourceBalance
      : wallet.id === destination?.id ? destinationBalance : undefined;
    if (balance === undefined || balance === Math.round(wallet.balance * 100)) return wallet;
    const { inactive: _inactive, ...activeWallet } = wallet;
    return { ...activeWallet, balance: balance / 100 };
  });
  return {
    wallets: updatedWallets,
    transaction: {
      ...transaction,
      amount: cents / 100,
      editHistory: [...transaction.editHistory, { description, amount: cents / 100, createdAt: new Date().toISOString() }],
    },
  };
}

export function editTransactionCategory(
  transaction: Transaction,
  category: string,
  reason: string,
): { transaction: Transaction; error?: never } | { error: string; transaction?: never } {
  if (transaction.void) return { error: "Voided transactions cannot be edited." };
  if (transaction.type === "transfer") return { error: "Transfers do not have categories." };
  const description = reason.trim();
  if (!description) return { error: "Enter a reason for the edit." };
  const nextCategory = category.trim();
  if (nextCategory === (transaction.category ?? "")) {
    return { error: "Enter a category different from the current category." };
  }
  return {
    transaction: {
      ...transaction,
      ...(nextCategory ? { category: nextCategory } : { category: undefined }),
      editHistory: [...transaction.editHistory, {
        description,
        kind: "category",
        category: nextCategory || null,
        amount: transaction.amount,
        createdAt: new Date().toISOString(),
      }],
    },
  };
}

export function editTransactionTitle(
  transaction: Transaction,
  title: string,
  reason: string,
): { transaction: Transaction; error?: never } | { error: string; transaction?: never } {
  if (transaction.void) return { error: "Voided transactions cannot be edited." };
  const description = reason.trim();
  if (!description) return { error: "Enter a reason for the edit." };
  const nextTitle = title.trim();
  if (!nextTitle) return { error: "Enter a title." };
  if (nextTitle.length > 200) return { error: "Enter a title up to 200 characters." };
  if (nextTitle === transaction.description) return { error: "Enter a title different from the current title." };
  return {
    transaction: {
      ...transaction,
      description: nextTitle,
      editHistory: [...transaction.editHistory, {
        description,
        kind: "title",
        titleValue: nextTitle,
        amount: transaction.amount,
        createdAt: new Date().toISOString(),
      }],
    },
  };
}

export function editTransactionNote(
  transaction: Transaction,
  note: string,
  reason: string,
): { transaction: Transaction; error?: never } | { error: string; transaction?: never } {
  if (transaction.void) return { error: "Voided transactions cannot be edited." };
  const description = reason.trim();
  if (!description) return { error: "Enter a reason for the edit." };
  const nextNote = note.trim();
  if (nextNote.length > 500) return { error: "Enter a note up to 500 characters." };
  if (nextNote === (transaction.note ?? "")) return { error: "Enter a note different from the current note." };
  return {
    transaction: {
      ...transaction,
      note: nextNote || undefined,
      editHistory: [...transaction.editHistory, {
        description,
        kind: "note",
        noteValue: nextNote || null,
        amount: transaction.amount,
        createdAt: new Date().toISOString(),
      }],
    },
  };
}

export function editTransactionDate(
  transaction: Transaction,
  date: string,
  reason: string,
  earliest: string,
  today: string,
): { transaction: Transaction; error?: never } | { error: string; transaction?: never } {
  if (transaction.void) return { error: "Voided transactions cannot be edited." };
  const description = reason.trim();
  if (!description) return { error: "Enter a reason for the edit." };
  // Round-trip the date so impossible days such as 2026-02-30 are rejected rather than rolled over.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    return { error: "Select a valid date." };
  }
  if (date < earliest || date > today) return { error: `Select a date between ${earliest} and today.` };
  if (date === transaction.date) return { error: "Enter a date different from the current date." };
  return {
    transaction: {
      ...transaction,
      date,
      editHistory: [...transaction.editHistory, {
        description,
        kind: "date",
        dateValue: date,
        amount: transaction.amount,
        createdAt: new Date().toISOString(),
      }],
    },
  };
}

export function createTransaction(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
  input: TransactionInput,
): { wallets: Wallet[]; transaction: Transaction; error?: never } | { error: string; wallets?: never; transaction?: never } {
  const description = input.description.trim();
  if (!description) return { error: "Enter a title." };
  if (description.length > 200) return { error: "Enter a title up to 200 characters." };
  const note = input.note?.trim() ?? "";
  if (note.length > 500) return { error: "Enter a note up to 500 characters." };
  const cents = Math.round(input.amount * 100);
  if (!Number.isFinite(input.amount) || input.amount <= 0 || !Number.isSafeInteger(cents) ||
      Math.abs(input.amount * 100 - cents) > 0.000001 || cents === 0) {
    return { error: "Enter an amount greater than zero with at most two decimal places." };
  }
  const available = transactionWallets(wallets);
  const source = available.find((wallet) => wallet.id === input.walletId);
  if (!source) return { error: "Select an existing account wallet." };
  const destination = input.type === "transfer"
    ? available.find((wallet) => wallet.id === input.toWalletId)
    : undefined;
  if (input.type === "transfer" && (!destination || destination.id === source.id)) {
    return { error: "Select two different account wallets for the transfer." };
  }
  const categoryInput = input.category.trim();
  const category = categoryInput
    ? transactionCategories(transactions).find((existing) => existing.toLocaleLowerCase() === categoryInput.toLocaleLowerCase()) ?? categoryInput
    : "";
  const sourceBalance = Math.round(source.balance * 100) + (input.type === "income" ? cents : -cents);
  const destinationBalance = destination ? Math.round(destination.balance * 100) + cents : 0;
  if (input.type !== "income" && sourceBalance < 0) {
    return { error: "The selected wallet does not have enough funds." };
  }
  if (!Number.isSafeInteger(sourceBalance) || !Number.isSafeInteger(destinationBalance)) {
    return { error: "The resulting wallet balance is too large." };
  }

  const transaction: Transaction = {
    id: input.id,
    date: input.date,
    type: input.type,
    amount: input.amount,
    initialAmount: input.amount,
    description,
    editHistory: [],
    ...(note ? { note } : {}),
    ...(input.type === "transfer"
      ? { fromWallet: source.name, toWallet: destination!.name }
      : category
        ? { wallet: source.name, category }
        : { wallet: source.name }),
  };
  const updatedWallets = wallets.map((wallet) => {
    let adjustment = 0;
    if (wallet.id === source.id) adjustment = input.type === "income" ? cents : -cents;
    if (wallet.id === destination?.id) adjustment = cents;
    return adjustment ? { ...wallet, balance: (Math.round(wallet.balance * 100) + adjustment) / 100 } : { ...wallet };
  });
  return { wallets: updatedWallets, transaction };
}
