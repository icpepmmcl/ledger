// What anonymous visitors are allowed to see. There is deliberately no field for member names,
// officer positions, receipts, void reasons or edit history.
import { visibleAccountPositions } from "./accounts.ts";
import type { LedgerSnapshot } from "./ledger-api.ts";

export type PublicTransaction = {
  id: string;
  date: string;
  type: "income" | "expense" | "transfer";
  amount: number;
  title: string;
  category: string | null;
  collection: string | null;
  voided: boolean;
};

export type PublicLedger = {
  // One entry per account. The officer position that holds it is deliberately left out.
  accounts: { wallets: { type: string; balance: number }[] }[];
  collections: { title: string; total: number; target: number | null }[];
  transactions: PublicTransaction[];
};

const cents = (value: number): number => Math.round(value * 100);

export function toPublicLedger(snapshot: LedgerSnapshot): PublicLedger {
  // The same accounts and wallets the officer view shows: funded accounts, without their empty closed wallets.
  const accounts = visibleAccountPositions(snapshot.wallets).map((position) => ({
    wallets: snapshot.wallets
      .filter((wallet) => wallet.position === position && (!wallet.inactive || wallet.balance !== 0))
      .map((wallet) => ({ type: wallet.type, balance: wallet.balance })),
  }));
  const collections = snapshot.collections ?? [];
  return {
    accounts,
    collections: collections.filter((collection) => !collection.archived).map((collection) => ({
      title: collection.title,
      total: snapshot.transactions.reduce((sum, transaction) =>
        sum + (transaction.collectionId === collection.id && !transaction.void ? cents(transaction.amount) : 0), 0) / 100,
      target: collection.target,
    })),
    transactions: snapshot.transactions.map((transaction) => ({
      id: transaction.id,
      date: transaction.date,
      type: transaction.type,
      amount: transaction.amount,
      title: transaction.description,
      category: transaction.category && transaction.category.toLocaleLowerCase() !== "initial balance" ? transaction.category : null,
      collection: collections.find((collection) => collection.id === transaction.collectionId)?.title ?? null,
      voided: Boolean(transaction.void),
    })),
  };
}

function invalid(): never {
  throw new Error("The public ledger response has an invalid shape.");
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
}

const list = (value: unknown): unknown[] => Array.isArray(value) ? value : invalid();
const text = (value: unknown): string => typeof value === "string" && value ? value : invalid();
const optionalText = (value: unknown): string | null => value === null || value === undefined || value === "" ? null : text(value);
const money = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : invalid();

// Copies only the known fields, so anything extra the server sends never reaches the page.
export function parsePublicLedger(value: unknown): PublicLedger {
  const data = record(value);
  return {
    accounts: list(data.accounts).map(record).map((account) => ({
      wallets: list(account.wallets).map(record).map((wallet) => ({ type: text(wallet.type), balance: money(wallet.balance) })),
    })),
    collections: list(data.collections).map(record).map((collection) => ({
      title: text(collection.title),
      total: money(collection.total),
      target: collection.target === null ? null : money(collection.target),
    })),
    transactions: list(data.transactions).map(record).map((transaction) => {
      const type = transaction.type;
      if (type !== "income" && type !== "expense" && type !== "transfer") return invalid();
      const date = text(transaction.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return invalid();
      return {
        id: text(transaction.id),
        date,
        type,
        amount: money(transaction.amount),
        title: text(transaction.title),
        category: optionalText(transaction.category),
        collection: optionalText(transaction.collection),
        voided: transaction.voided === true,
      };
    }),
  };
}
