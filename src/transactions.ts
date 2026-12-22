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
};

export function transactionWallets(wallets: readonly Wallet[]): Wallet[] {
  const positions = new Set(visibleAccountPositions(wallets));
  return wallets.filter((wallet) => positions.has(wallet.position));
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

export function createTransaction(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
  input: TransactionInput,
): { wallets: Wallet[]; transaction: Transaction; error?: never } | { error: string; wallets?: never; transaction?: never } {
  const description = input.description.trim();
  if (!description) return { error: "Enter a title." };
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
  if (input.type !== "transfer" && !categoryInput) return { error: "Enter a category." };
  const category = transactionCategories(transactions)
    .find((existing) => existing.toLocaleLowerCase() === categoryInput.toLocaleLowerCase()) ?? categoryInput;
  const sourceBalance = Math.round(source.balance * 100) + (input.type === "income" ? cents : -cents);
  const destinationBalance = destination ? Math.round(destination.balance * 100) + cents : 0;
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
    ...(input.type === "transfer"
      ? { fromWallet: source.name, toWallet: destination!.name }
      : { wallet: source.name, category }),
  };
  const updatedWallets = wallets.map((wallet) => {
    let adjustment = 0;
    if (wallet.id === source.id) adjustment = input.type === "income" ? cents : -cents;
    if (wallet.id === destination?.id) adjustment = cents;
    return adjustment ? { ...wallet, balance: (Math.round(wallet.balance * 100) + adjustment) / 100 } : { ...wallet };
  });
  return { wallets: updatedWallets, transaction };
}
