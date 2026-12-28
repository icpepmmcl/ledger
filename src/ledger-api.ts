import type { SupabaseClient } from "@supabase/supabase-js";
import type { Wallet } from "./accounts.ts";
import type { Transaction, TransactionEdit } from "./transaction-history.ts";
import { receiptFilename } from "./receipt-validation.ts";
import type { Collection } from "./collections.ts";

export type LedgerSnapshot = {
  canWrite: boolean;
  voidEnabled: boolean;
  receiptsEnabled?: boolean;
  transactionReceiptCreationEnabled?: boolean;
  categoryEditsEnabled?: boolean;
  titleEditsEnabled?: boolean;
  dateEditsEnabled?: boolean;
  notesEnabled?: boolean;
  collectionsEnabled?: boolean;
  collectionGoalsOptional?: boolean;
  collectionLifecycleEnabled?: boolean;
  collectionMembersEnabled?: boolean;
  collectionOpenAmountsEnabled?: boolean;
  collectionExpensesEnabled?: boolean;
  collectionReturnsEnabled?: boolean;
  collections?: Collection[];
  officerPosition?: string;
  wallets: Wallet[];
  transactions: Transaction[];
  flagsEnabled?: boolean;
};

export type LedgerAction = "create_account" | "add_wallet" | "create_transaction" | "edit_transaction" | "void_transaction"
  | "create_collection" | "edit_collection" | "set_transaction_collection" | "create_collected_income"
  | "set_collection_archived" | "delete_collection" | "set_flag";

export type ReceiptInput = { file: File; reason?: string; title?: string; version?: number };
export type ReceiptUploadProgress = (percent: number | null) => void;

export interface Ledger {
  load(): Promise<LedgerSnapshot>;
  apply(requestId: string, action: LedgerAction, payload: Record<string, unknown>): Promise<LedgerSnapshot>;
  setReceipt(requestId: string, transactionId: string, input: ReceiptInput, onProgress?: ReceiptUploadProgress): Promise<LedgerSnapshot>;
  getReceipt(transactionId: string, versionId?: string): Promise<{ blob: Blob; name: string }>;
  watch(onChange: () => void, onConnected: () => void, onError: (error: unknown) => void): () => void;
}

const receiptProgress = new WeakMap<FormData, ReceiptUploadProgress>();

export const receiptUploadFetch: typeof fetch = (input, init) => {
  const form = init?.body;
  if (!(form instanceof FormData)) return fetch(input, init);
  const onProgress = receiptProgress.get(form);
  if (!onProgress) return fetch(input, init);

  return new Promise<Response>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const signal = init?.signal;
    const abort = (): void => request.abort();
    const cleanup = (): void => signal?.removeEventListener("abort", abort);
    if (signal?.aborted) {
      reject(new DOMException("The request was aborted.", "AbortError"));
      return;
    }
    request.open(init?.method ?? "POST", String(input));
    new Headers(init?.headers).forEach((value, name) => request.setRequestHeader(name, value));
    request.responseType = "blob";
    request.upload.onprogress = (event) => {
      onProgress(event.lengthComputable && event.total > 0
        ? Math.min(100, Math.floor(event.loaded * 100 / event.total))
        : null);
    };
    request.upload.onload = () => onProgress(100);
    request.onload = () => {
      cleanup();
      if (request.status === 0) {
        reject(new TypeError("Could not reach the receipt service."));
        return;
      }
      const headers = new Headers();
      for (const line of request.getAllResponseHeaders().trim().split(/[\r\n]+/)) {
        const separator = line.indexOf(":");
        if (separator > 0) headers.append(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
      }
      const body = [204, 205, 304].includes(request.status) ? null : request.response as Blob;
      resolve(new Response(body, { status: request.status, statusText: request.statusText, headers }));
    };
    request.onerror = () => {
      cleanup();
      reject(new TypeError("Could not reach the receipt service."));
    };
    request.onabort = () => {
      cleanup();
      reject(new DOMException("The request was aborted.", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      request.send(form);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
};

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
  if (entry.kind !== undefined && entry.kind !== "amount" && entry.kind !== "receipt" && entry.kind !== "category" &&
      entry.kind !== "title" && entry.kind !== "date" && entry.kind !== "note") {
    throw new Error("The ledger response contains an invalid edit type.");
  }
  if (entry.kind === "title" && typeof entry.titleValue !== "string") {
    throw new Error("The ledger response contains an invalid title edit.");
  }
  if (entry.kind === "note" && entry.noteValue !== null && typeof entry.noteValue !== "string") {
    throw new Error("The ledger response contains an invalid note edit.");
  }
  if (entry.kind === "date" && (typeof entry.dateValue !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.dateValue))) {
    throw new Error("The ledger response contains an invalid date edit.");
  }
  if (entry.kind === "receipt" && (typeof entry.receiptVersionId !== "string" || !/^[1-9]\d{0,18}$/.test(entry.receiptVersionId))) {
    throw new Error("The ledger response contains an invalid receipt version.");
  }
  return {
    description: text(entry.description),
    amount: amount(entry.amount),
    createdAt: text(entry.createdAt),
    createdBy: text(entry.createdBy),
    createdByPosition: text(entry.createdByPosition),
    ...(entry.kind === "receipt" ? { kind: "receipt" as const, receiptVersionId: text(entry.receiptVersionId) } : {}),
    ...(entry.kind === "category"
      ? { kind: "category" as const, category: entry.category == null ? null : text(entry.category) }
      : {}),
    ...(entry.kind === "title" ? { kind: "title" as const, titleValue: text(entry.titleValue) } : {}),
    ...(entry.kind === "note"
      ? { kind: "note" as const, noteValue: entry.noteValue == null ? null : text(entry.noteValue) }
      : {}),
    ...(entry.kind === "date" ? { kind: "date" as const, dateValue: text(entry.dateValue) } : {}),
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
  if (data.receiptsEnabled !== undefined && typeof data.receiptsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid receipt capability.");
  }
  if (data.transactionReceiptCreationEnabled !== undefined && typeof data.transactionReceiptCreationEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid transaction receipt capability.");
  }
  if (data.categoryEditsEnabled !== undefined && typeof data.categoryEditsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid category edit capability.");
  }
  if (data.titleEditsEnabled !== undefined && typeof data.titleEditsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid title edit capability.");
  }
  if (data.dateEditsEnabled !== undefined && typeof data.dateEditsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid date edit capability.");
  }
  if (data.notesEnabled !== undefined && typeof data.notesEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid note capability.");
  }
  if (data.collectionsEnabled !== undefined && typeof data.collectionsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid collection capability.");
  }
  if (data.collectionGoalsOptional !== undefined && typeof data.collectionGoalsOptional !== "boolean") {
    throw new Error("The ledger response contains invalid collection goal capability.");
  }
  if (data.collectionLifecycleEnabled !== undefined && typeof data.collectionLifecycleEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid collection lifecycle capability.");
  }
  if (data.collectionMembersEnabled !== undefined && typeof data.collectionMembersEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid collection people capability.");
  }
  if (data.collectionOpenAmountsEnabled !== undefined && typeof data.collectionOpenAmountsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid open amount capability.");
  }
  if (data.collectionExpensesEnabled !== undefined && typeof data.collectionExpensesEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid collection expense capability.");
  }
  if (data.collectionReturnsEnabled !== undefined && typeof data.collectionReturnsEnabled !== "boolean") {
    throw new Error("The ledger response contains invalid collection return capability.");
  }
  if (data.officerPosition !== undefined && data.officerPosition !== null &&
      (typeof data.officerPosition !== "string" || !data.officerPosition.trim())) {
    throw new Error("The ledger response contains an invalid officer position.");
  }
  if (data.collectionsEnabled === true && !Array.isArray(data.collections)) {
    throw new Error("The ledger response contains invalid collections.");
  }
  const collections: Collection[] = (data.collectionsEnabled === true ? data.collections as unknown[] : []).map((value) => {
    const entry = object(value);
    if (!Array.isArray(entry.editHistory)) throw new Error("The ledger response contains invalid collection history.");
    const target = entry.target === null && data.collectionGoalsOptional === true ? null : amount(entry.target);
    if (target !== null && target <= 0) throw new Error("The ledger response contains an invalid collection target.");
    if (data.collectionLifecycleEnabled === true && typeof entry.archived !== "boolean") {
      throw new Error("The ledger response contains an invalid collection archive state.");
    }
    let people: Pick<Collection, "members" | "acceptsSponsors"> = {};
    if (data.collectionMembersEnabled === true) {
      if (!Array.isArray(entry.members) || typeof entry.acceptsSponsors !== "boolean") {
        throw new Error("The ledger response contains invalid collection people.");
      }
      const members = entry.members.map((value) => {
        const member = object(value);
        const goal = member.goal === null && data.collectionOpenAmountsEnabled === true ? null : amount(member.goal);
        if (goal !== null && goal <= 0) throw new Error("The ledger response contains an invalid person amount.");
        return { id: text(member.id), name: text(member.name), goal };
      });
      if (new Set(members.map((member) => member.id)).size !== members.length) {
        throw new Error("The ledger response contains duplicate people.");
      }
      people = { members, acceptsSponsors: entry.acceptsSponsors };
    }
    return {
      id: text(entry.id), title: text(entry.title), target, archived: entry.archived === true, ...people,
      editHistory: entry.editHistory.map((value) => {
        const edit = object(value);
        const createdAt = text(edit.createdAt);
        if (Number.isNaN(Date.parse(createdAt))) throw new Error("The ledger response contains an invalid collection timestamp.");
        return { description: text(edit.description), createdAt, createdByPosition: text(edit.createdByPosition) };
      }),
    };
  });
  const collectionIds = new Set(collections.map((entry) => entry.id));
  if (collectionIds.size !== collections.length) throw new Error("The ledger response contains duplicate collections.");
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
    if (entry.hasReceipt !== undefined && typeof entry.hasReceipt !== "boolean") {
      throw new Error("The ledger response contains invalid receipt information.");
    }
    if (entry.hasReceipt === true) transaction.hasReceipt = true;
    if (entry.note !== undefined && entry.note !== null) transaction.note = text(entry.note);
    if (entry.collectionId !== undefined && entry.collectionId !== null) {
      transaction.collectionId = text(entry.collectionId);
      const linkable = transaction.type === "income" || (transaction.type === "expense" && data.collectionExpensesEnabled === true);
      if (!linkable || !collectionIds.has(transaction.collectionId)) {
        throw new Error("The ledger response references an invalid collection.");
      }
    }
    if (data.collectionMembersEnabled === true && entry.collectionMemberId !== undefined && entry.collectionMemberId !== null) {
      const memberId = text(entry.collectionMemberId);
      const collection = collections.find((item) => item.id === transaction.collectionId);
      if (!collection?.members?.some((member) => member.id === memberId)) {
        throw new Error("The ledger response references an invalid collection person.");
      }
      transaction.collectionMemberId = memberId;
    }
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
  return {
    canWrite: data.canWrite, voidEnabled: data.voidEnabled === true,
    receiptsEnabled: data.receiptsEnabled === true,
    transactionReceiptCreationEnabled: data.transactionReceiptCreationEnabled === true,
    categoryEditsEnabled: data.categoryEditsEnabled === true, titleEditsEnabled: data.titleEditsEnabled === true,
    dateEditsEnabled: data.dateEditsEnabled === true, collectionsEnabled: data.collectionsEnabled === true,
    collectionGoalsOptional: data.collectionGoalsOptional === true, collectionLifecycleEnabled: data.collectionLifecycleEnabled === true,
    collectionMembersEnabled: data.collectionMembersEnabled === true,
    collectionOpenAmountsEnabled: data.collectionOpenAmountsEnabled === true,
    collectionExpensesEnabled: data.collectionExpensesEnabled === true,
    collectionReturnsEnabled: data.collectionReturnsEnabled === true, collections, notesEnabled: data.notesEnabled === true,
    ...(typeof data.officerPosition === "string" ? { officerPosition: data.officerPosition } : {}), wallets, transactions,
  };
}

/** Adds each flag's explanation to its transaction. */
export function applyFlags(snapshot: LedgerSnapshot, value: unknown): LedgerSnapshot {
  if (!Array.isArray(value)) throw new Error("The ledger response contains invalid flags.");
  const notes = new Map(value.map((entry) => {
    const flag = object(entry);
    return [text(flag.transactionId), text(flag.note)];
  }));
  return {
    ...snapshot,
    transactions: snapshot.transactions.map((transaction) => notes.has(transaction.id)
      ? { ...transaction, flag: notes.get(transaction.id) }
      : transaction),
    flagsEnabled: true,
  };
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
      return await this.withFlags(parseLedgerSnapshot(data), controller.signal);
    } finally {
      clearTimeout(timeout);
    }
  }

  // Flags come from their own function, which a database without the flags migration does not have.
  private async withFlags(snapshot: LedgerSnapshot, signal: AbortSignal): Promise<LedgerSnapshot> {
    const { data, error } = await this.client.rpc("ledger_flags").abortSignal(signal);
    if (error?.code === "PGRST202") return snapshot;
    if (error) {
      console.error("Could not load the flags.", error);
      throw new LedgerRequestError("Could not load the ledger. Check your connection and access permissions.", false);
    }
    return applyFlags(snapshot, data);
  }

  private async receiptRequest(form: FormData): Promise<{ data: unknown; response?: Response }> {
    const { data, error, response } = await this.client.functions.invoke("ledger-receipts", { body: form, timeout: 180_000 });
    if (error) {
      let message = "Could not confirm the receipt. Retry without changing the form.";
      if (response) {
        try {
          const body: unknown = await response.json();
          if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
            message = body.error;
          }
        } catch (parseError) {
          console.error("Could not read the receipt service error.", parseError);
        }
      } else {
        console.error("Could not reach the receipt service.", error);
      }
      throw new LedgerRequestError(message, !response || response.status >= 500);
    }
    return { data, response };
  }

  async setReceipt(requestId: string, transactionId: string, input: ReceiptInput, onProgress?: ReceiptUploadProgress): Promise<LedgerSnapshot> {
    const form = new FormData();
    form.set("action", "upload");
    form.set("requestId", requestId);
    form.set("transactionId", transactionId);
    if (input.reason) form.set("reason", input.reason);
    form.set("file", input.file, receiptFilename(transactionId, input.file.type, input.title, input.version));
    if (onProgress) receiptProgress.set(form, onProgress);
    let data: unknown;
    try {
      ({ data } = await this.receiptRequest(form));
    } finally {
      receiptProgress.delete(form);
    }
    if (typeof data !== "object" || data === null || !("ok" in data) || data.ok !== true) {
      throw new LedgerRequestError("Could not confirm the receipt. Retry without changing the form.", true);
    }
    try {
      return await this.load();
    } catch (error) {
      console.error("Could not refresh the ledger after saving the receipt.", error);
      throw new LedgerRequestError("Could not confirm the receipt. Retry without changing the form.", true);
    }
  }

  async getReceipt(transactionId: string, versionId?: string): Promise<{ blob: Blob; name: string }> {
    const form = new FormData();
    form.set("action", "view");
    form.set("transactionId", transactionId);
    if (versionId) form.set("versionId", versionId);
    const { data, response } = await this.receiptRequest(form);
    if (!(data instanceof Blob)) throw new LedgerRequestError("The receipt response is invalid.", false);
    const disposition = response?.headers.get("Content-Disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    if (!encoded) throw new LedgerRequestError("The receipt filename is missing.", false);
    let name: string;
    try {
      name = decodeURIComponent(encoded);
    } catch {
      throw new LedgerRequestError("The receipt filename is invalid.", false);
    }
    if (!name || name.includes("/") || name.includes("\\")) {
      throw new LedgerRequestError("The receipt filename is invalid.", false);
    }
    return { blob: data, name };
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
      if (action === "set_flag") {
        const { error } = await this.client.rpc("ledger_set_flag", {
          p_transaction_id: payload.transactionId,
          p_note: payload.note,
        }).abortSignal(controller.signal);
        if (error) {
          if (error.code === "P0001" || error.code === "42501") throw new LedgerRequestError(error.message, false);
          console.error("Could not confirm the flag.", error);
          throw new LedgerRequestError("Could not confirm the change. Try again.", true);
        }
        return await this.load();
      }
      const collectionsAction = action === "create_collection" || action === "edit_collection" || action === "set_collection_archived" || action === "delete_collection" ||
        action === "set_transaction_collection" || action === "create_collected_income";
      const { data, error } = await this.client.rpc(collectionsAction ? "ledger_collection_apply" : "ledger_apply", {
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
        return await this.withFlags(parseLedgerSnapshot(data), controller.signal);
      } catch (error) {
        console.error("The ledger change returned an invalid response.", error);
        throw new LedgerRequestError("Could not confirm the change. Retry without changing the form.", true);
      }
    } finally {
      clearTimeout(timeout);
    }
  }
}
