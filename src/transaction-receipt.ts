import { LedgerRequestError, type Ledger, type LedgerSnapshot, type ReceiptUploadProgress } from "./ledger-api.ts";

export class TransactionReceiptCreation {
  private readonly transactionId = crypto.randomUUID();
  private readonly creationRequestId = crypto.randomUUID();
  private receiptRequestId = crypto.randomUUID();
  private created = false;
  private readonly ledger: Ledger;
  private readonly action: "create_transaction" | "create_collected_income";
  private readonly payload: Record<string, unknown>;
  private file: File;

  constructor(
    ledger: Ledger,
    action: "create_transaction" | "create_collected_income",
    payload: Record<string, unknown>,
    file: File,
  ) {
    this.ledger = ledger;
    this.action = action;
    this.payload = payload;
    this.file = file;
  }

  get transactionCreated(): boolean {
    return this.created;
  }

  replaceReceipt(file: File): void {
    this.file = file;
    this.receiptRequestId = crypto.randomUUID();
  }

  async save(onProgress: ReceiptUploadProgress): Promise<LedgerSnapshot> {
    if (!this.created) {
      const snapshot = await this.ledger.apply(this.creationRequestId, this.action, {
        ...this.payload,
        transactionId: this.transactionId,
      });
      if (!snapshot.transactions.some((transaction) => transaction.id === this.transactionId)) {
        throw new LedgerRequestError(
          "The server did not confirm the transaction ID. Inspect the ledger before starting another transaction.",
          true,
        );
      }
      this.created = true;
    }
    const title = typeof this.payload.description === "string" ? this.payload.description : "";
    return this.ledger.setReceipt(this.receiptRequestId, this.transactionId, { file: this.file, title, version: 1 }, onProgress);
  }
}
