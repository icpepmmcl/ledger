// What anonymous visitors are allowed to see. There is deliberately no field for member names,
// officer positions, receipts, void reasons or edit history.
import { visibleAccountPositions } from "./accounts.ts";
import { collectionReturned, collectionSpent, collectionTotal } from "./collections.ts";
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

export type PublicWallet = { type: string; balance: number };

export type PublicLedger = {
  // One total per wallet type, across every account, so nothing shows how the money is split.
  wallets: PublicWallet[];
  collections: { title: string; total: number; spent: number; returned: number; target: number | null }[];
  transactions: PublicTransaction[];
};

const cents = (value: number): number => Math.round(value * 100);

function combineByType(wallets: readonly PublicWallet[]): PublicWallet[] {
  const totals = new Map<string, number>();
  for (const wallet of wallets) totals.set(wallet.type, (totals.get(wallet.type) ?? 0) + cents(wallet.balance));
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([type, total]) => ({ type, balance: total / 100 }));
}

export function toPublicLedger(snapshot: LedgerSnapshot): PublicLedger {
  // The wallets the officer view shows: those of funded accounts, without their empty closed ones.
  const funded = new Set(visibleAccountPositions(snapshot.wallets));
  const wallets = combineByType(snapshot.wallets.filter((wallet) => funded.has(wallet.position) && (!wallet.inactive || wallet.balance !== 0)));
  const collections = snapshot.collections ?? [];
  return {
    wallets,
    collections: collections.filter((collection) => !collection.archived).map((collection) => ({
      title: collection.title,
      total: collectionTotal(collection, snapshot.transactions),
      spent: collectionSpent(collection, snapshot.transactions),
      returned: collectionReturned(collection, snapshot.transactions),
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
    // The response groups wallets under accounts. They are merged here too, whatever the database sends.
    wallets: combineByType(list(data.accounts).map(record).flatMap((account) =>
      list(account.wallets).map(record).map((wallet) => ({ type: text(wallet.type), balance: money(wallet.balance) })))),
    collections: list(data.collections).map(record).map((collection) => ({
      title: text(collection.title),
      total: money(collection.total),
      // Absent until the database supports linking expenses.
      spent: collection.spent === undefined ? 0 : money(collection.spent),
      returned: collection.returned === undefined ? 0 : money(collection.returned),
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
