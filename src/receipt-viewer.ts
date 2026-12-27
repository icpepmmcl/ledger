import { escapeHtml } from "./accounts.ts";
import type { Transaction } from "./transaction-history.ts";

export type ReceiptFile = { blob: Blob; name: string };
type LoadReceipt = (transactionId: string, versionId?: string) => Promise<ReceiptFile>;

const MAX_CACHED_BYTES = 80 * 1024 * 1024;

/** A replacement receipt adds a history entry, so its ID tells a cached file is out of date. */
export function currentReceiptVersion(transaction: Transaction): string | undefined {
  return [...transaction.editHistory].reverse().find((entry) => entry.receiptVersionId)?.receiptVersionId;
}

// Receipts already fetched stay in memory until the page is closed or the officer signs out.
// Nothing is written to the device.
export class ReceiptCache {
  private readonly files = new Map<string, Promise<ReceiptFile>>();
  private readonly sizes = new Map<string, number>();
  private readonly load: LoadReceipt;

  constructor(load: LoadReceipt) {
    this.load = load;
  }

  get(transaction: Transaction, versionId?: string): Promise<ReceiptFile> {
    const version = versionId ?? currentReceiptVersion(transaction);
    const key = `${transaction.id}:${version ?? ""}`;
    const cached = this.files.get(key);
    if (cached) return cached;
    const file = this.load(transaction.id, versionId).then((receipt) => {
      this.sizes.set(key, receipt.blob.size);
      this.trim(key);
      return receipt;
    }, (error: unknown) => {
      // A failed request is tried again next time.
      this.files.delete(key);
      throw error;
    });
    this.files.set(key, file);
    return file;
  }

  private trim(keep: string): void {
    let total = [...this.sizes.values()].reduce((sum, size) => sum + size, 0);
    for (const [key, size] of this.sizes) {
      if (total <= MAX_CACHED_BYTES) return;
      if (key === keep) continue;
      this.sizes.delete(key);
      this.files.delete(key);
      total -= size;
    }
  }
}

/** Transactions with a receipt, newest first, in the order the ledger lists them. */
export function receiptTransactions(transactions: readonly Transaction[]): Transaction[] {
  return transactions.filter((transaction) => transaction.hasReceipt).reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function setupReceiptViewer(modal: HTMLDialogElement, options: {
  cache: ReceiptCache;
  transactions: () => Transaction[];
  details: (transaction: Transaction) => [string, string][];
  onError: (error: unknown) => void;
}): { open: (transaction: Transaction, versionId?: string) => Promise<void> } {
  const image = modal.querySelector<HTMLImageElement>("#receipt-preview-image")!;
  const download = modal.querySelector<HTMLAnchorElement>("#receipt-preview-download")!;
  const info = modal.querySelector<HTMLElement>("#receipt-preview-details")!;
  const position = modal.querySelector<HTMLElement>("#receipt-preview-position")!;
  const previous = modal.querySelector<HTMLButtonElement>("#receipt-preview-previous")!;
  const next = modal.querySelector<HTMLButtonElement>("#receipt-preview-next")!;
  const navigation = modal.querySelector<HTMLElement>(".receipt-preview__nav")!;
  let url = "";
  let list: Transaction[] = [];
  let index = 0;
  let request = 0;
  let turns = 0;

  // Turns the picture and resizes it so that it still fits its box when sideways.
  const fit = (): void => {
    const { clientWidth: width, clientHeight: height, naturalWidth, naturalHeight } = image;
    const sideways = turns % 2 !== 0 && naturalWidth > 0 && naturalHeight > 0;
    const scale = sideways ? Math.min(width / naturalHeight, height / naturalWidth) /
      Math.min(width / naturalWidth, height / naturalHeight) : 1;
    image.style.transform = turns ? `rotate(${turns * 90}deg) scale(${scale})` : "";
  };
  // A different receipt starts upright, without spinning back.
  const upright = (): void => {
    turns = 0;
    image.style.transition = "none";
    image.style.transform = "";
    void image.offsetWidth;
    image.style.transition = "";
  };
  modal.querySelector<HTMLButtonElement>("#receipt-preview-rotate")!.addEventListener("click", () => {
    if (modal.classList.contains("is-loading") || !url) return;
    turns += 1;
    fit();
  });
  window.addEventListener("resize", () => { if (modal.open) fit(); });

  const release = (): void => {
    if (url) URL.revokeObjectURL(url);
    url = "";
    upright();
    image.removeAttribute("src");
    download.removeAttribute("href");
  };

  const show = async (transaction: Transaction, versionId?: string): Promise<void> => {
    const current = ++request;
    modal.classList.add("is-loading");
    const height = modal.offsetHeight;
    info.innerHTML = options.details(transaction)
      .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
    // An older version from the edit history is shown on its own.
    navigation.hidden = versionId !== undefined || list.length < 2;
    position.textContent = `${index + 1} of ${list.length}`;
    previous.disabled = index <= 0;
    next.disabled = index >= list.length - 1;
    // Longer details glide the window to its new height instead of snapping.
    if (modal.open && height !== modal.offsetHeight && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      modal.animate([{ height: `${height}px` }, { height: `${modal.offsetHeight}px` }],
        { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    }
    try {
      const { blob, name } = await options.cache.get(transaction, versionId);
      if (current !== request) return;
      release();
      url = URL.createObjectURL(blob);
      image.src = url;
      image.alt = `Receipt for ${transaction.description}`;
      download.href = url;
      download.download = name;
      await image.decode();
      if (current !== request) return;
      modal.classList.remove("is-loading");
      // The neighbours are fetched ahead, so stepping to them is instant.
      if (versionId === undefined) {
        for (const neighbour of [list[index + 1], list[index - 1]]) {
          if (neighbour) void options.cache.get(neighbour).catch(() => {});
        }
      }
    } catch (error) {
      if (current !== request) return;
      release();
      modal.classList.remove("is-loading");
      image.alt = "This receipt could not be shown.";
      throw error;
    }
  };

  const step = (by: number): void => {
    if (navigation.hidden || !list[index + by]) return;
    index += by;
    release();
    void show(list[index]).catch(options.onError);
  };
  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  modal.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
  });
  modal.addEventListener("close", () => {
    request += 1;
    release();
  });

  return {
    async open(transaction, versionId) {
      // Fetched before the window opens, so it does not appear empty.
      await options.cache.get(transaction, versionId);
      if (!modal.isConnected || modal.open) return;
      list = options.transactions();
      index = Math.max(0, list.findIndex((entry) => entry.id === transaction.id));
      modal.showModal();
      await show(transaction, versionId);
    },
  };
}
