import type { SupabaseClient } from "@supabase/supabase-js";
import type { Wallet } from "./accounts.ts";
import type { Transaction, TransactionEdit } from "./transaction-history.ts";

export type LedgerSnapshot = {
  canWrite: boolean;
  voidEnabled: boolean;
  wallets: Wallet[];
  transactions: Transaction[];
};

export type LedgerAction = "create_account" | "add_wallet" | "create_transaction" | "edit_transaction" | "void_transaction";

export interface Ledger {
  load(): Promise<LedgerSnapshot>;
  apply(requestId: string, action: LedgerAction, payload: Record<string, unknown>): Promise<LedgerSnapshot>;
  watch(onChange: () => void, onConnected: () => void, onError: (error: unknown) => void): () => void;
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("The ledger response has an invalid shape.");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new Error("The ledger response contains invalid text.");
  return value;
}

function amount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 ||
      !Number.isSafeInteger(Math.round(value * 100))) {
    throw new Error("The ledger response contains an invalid amount.");
  }
  return value;
}

function parseEdit(value: unknown): TransactionEdit {
  const entry = object(value);
  return {
    description: text(entry.description),
    amount: amount(entry.amount),
    createdAt: text(entry.createdAt),
    createdBy: text(entry.createdBy),
    createdByPosition: text(entry.createdByPosition),
  };
}

export function parseLedgerSnapshot(value: unknown): LedgerSnapshot {
  const data = object(value);
  if (typeof data.canWrite !== "boolean" || !Array.isArray(data.wallets) || !Array.isArray(data.transactions)) {
    throw new Error("The ledger response has an invalid shape.");
  }
  if (data.voidEnabled !== undefined && typeof data.voidEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid void capability.");
  }
  const wallets = data.wallets.map((value): Wallet => {
    const wallet = object(value);
    if (typeof wallet.inactive !== "boolean") throw new Error("The ledger response contains an invalid wallet.");
    return {
      id: text(wallet.id),
      name: text(wallet.name),
      position: text(wallet.position),
      type: text(wallet.type),
      balance: amount(wallet.balance),
      inactive: wallet.inactive,
    };
  });
  const walletIds = new Set(wallets.map((wallet) => wallet.id));
  if (walletIds.size !== wallets.length) throw new Error("The ledger response contains duplicate wallets.");
  const transactions = data.transactions.map((value): Transaction => {
    const entry = object(value);
    if ((entry.type !== "income" && entry.type !== "expense" && entry.type !== "transfer") ||
        !Array.isArray(entry.editHistory)) {
      throw new Error("The ledger response contains an invalid transaction.");
    }
    const transaction: Transaction = {
      id: text(entry.id),
      date: text(entry.date),
      type: entry.type,
      description: text(entry.description),
      amount: amount(entry.amount),
      initialAmount: amount(entry.initialAmount),
      createdBy: text(entry.createdBy),
      createdAt: text(entry.createdAt),
      createdByPosition: text(entry.createdByPosition),
      editHistory: entry.editHistory.map(parseEdit),
    };
    if (entry.void !== undefined && entry.void !== null) {
      const voidEntry = object(entry.void);
      transaction.void = {
        reason: text(voidEntry.reason),
        createdAt: text(voidEntry.createdAt),
        createdBy: text(voidEntry.createdBy),
        createdByPosition: text(voidEntry.createdByPosition),
      };
      if (Number.isNaN(Date.parse(transaction.void.createdAt))) {
        throw new Error("The ledger response contains an invalid void timestamp.");
      }
    }
    if (entry.type === "transfer") {
      transaction.fromWalletId = text(entry.fromWalletId);
      transaction.fromWallet = text(entry.fromWallet);
      transaction.toWalletId = text(entry.toWalletId);
      transaction.toWallet = text(entry.toWallet);
      if (!walletIds.has(transaction.fromWalletId) || !walletIds.has(transaction.toWalletId) ||
          transaction.fromWalletId === transaction.toWalletId) {
        throw new Error("The ledger response references an invalid transfer wallet.");
      }
    } else {
      transaction.walletId = text(entry.walletId);
      transaction.wallet = text(entry.wallet);
      if (!walletIds.has(transaction.walletId)) throw new Error("The ledger response references an invalid wallet.");
      if (entry.category !== undefined && entry.category !== null) transaction.category = text(entry.category);
    }
    return transaction;
  });
  if (new Set(transactions.map((transaction) => transaction.id)).size !== transactions.length) {
    throw new Error("The ledger response contains duplicate transactions.");
  }
  return { canWrite: data.canWrite, voidEnabled: data.voidEnabled === true, wallets, transactions };
}

export class LedgerRequestError extends Error {
  readonly outcomeUnknown: boolean;

  constructor(message: string, outcomeUnknown: boolean) {
    super(message);
    this.outcomeUnknown = outcomeUnknown;
  }
}

export class SupabaseLedger {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async load(): Promise<LedgerSnapshot> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const { data, error } = await this.client.rpc("ledger_snapshot").abortSignal(controller.signal);
      if (error) {
        console.error("Could not load the ledger.", error);
        throw new LedgerRequestError(
          error.code === "42501" ? error.message : "Could not load the ledger. Check your connection and access permissions.",
          false,
        );
      }
      return parseLedgerSnapshot(data);
    } finally {
      clearTimeout(timeout);
    }
  }

  watch(onChange: () => void, onConnected: () => void, onError: (error: unknown) => void): () => void {
    let active = true;
    const channel = this.client.channel("ledger-updates", { config: { private: true } })
      .on("broadcast", { event: "changed" }, onChange)
      .subscribe((status, error) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          onConnected();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          onError(error ?? new Error(`Realtime channel status: ${status}`));
        }
      });
    return () => {
      active = false;
      void this.client.removeChannel(channel).then((status) => {
        if (status !== "ok") console.error("Could not remove the ledger update channel:", status);
      }, (error: unknown) => console.error("Could not remove the ledger update channel.", error));
    };
  }

  async apply(requestId: string, action: LedgerAction, payload: Record<string, unknown>): Promise<LedgerSnapshot> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const { data, error } = await this.client.rpc("ledger_apply", {
        p_request_id: requestId,
        p_action: action,
        p_payload: payload,
      }).abortSignal(controller.signal);
      if (error) {
        if (error.code === "P0001" || error.code === "42501") throw new LedgerRequestError(error.message, false);
        console.error("Could not confirm the ledger change.", error);
        throw new LedgerRequestError("Could not confirm the change. Retry without changing the form.", true);
      }
      try {
        return parseLedgerSnapshot(data);
      } catch (error) {
        console.error("The ledger change returned an invalid response.", error);
        throw new LedgerRequestError("Could not confirm the change. Retry without changing the form.", true);
      }
    } finally {
      clearTimeout(timeout);
    }
  }
}
