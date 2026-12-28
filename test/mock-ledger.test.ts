import assert from "node:assert/strict";
import test from "node:test";
import { isMockEnvironment, MockLedger } from "../src/mock-ledger.ts";
import { voidEditCount } from "../src/transaction-history.ts";
import { ledgerToday, monthDates, monthIndex } from "../src/transaction-calendar.ts";
import { MAX_RECEIPT_BYTES, receiptType } from "../src/receipt-validation.ts";
import { collectionProjection, collectionSpent, collectionTotal, memberTotal, membersError, parseMemberNames, renderCollection } from "../src/collections.ts";
import { LedgerRequestError, type LedgerAction, type ReceiptInput } from "../src/ledger-api.ts";
import { TransactionReceiptCreation } from "../src/transaction-receipt.ts";

import { toPublicLedger } from "../src/public-ledger-data.ts";

const today = ledgerToday();
const date = monthDates(monthIndex(today), today)[0];

test("collection action menus are uniquely identified and available only to editors", () => {
  const collection = { id: "fund", title: 'Fund "A"', target: 200, editHistory: [] };
  const editorCard = renderCollection(collection, [], true, 2);
  assert.match(editorCard, /aria-label="Actions for Fund &quot;A&quot;"/);
  assert.match(editorCard, /aria-controls="collection-menu-2"/);
  assert.match(editorCard, /id="collection-menu-2" role="menu" hidden/);
  assert.match(editorCard, /role="menuitem" data-collection-edit="fund"/);
  assert.doesNotMatch(renderCollection(collection, [], false, 2), /data-collection-edit/);
});

test("collections link income without duplicating balances and project only remaining goals", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("collection", "create_collection", { title: "Fund", target: 200 });
  const collection = snapshot.collections![0];
  snapshot = await ledger.apply("link", "set_transaction_collection", {
    transactionId: "mock-income", collectionId: collection.id, expectedCollectionId: "", reason: "Contribution",
  });
  assert.equal(snapshot.wallets[0].balance, 1000);
  assert.equal(collectionTotal(collection, snapshot.transactions), 100);
  assert.equal(collectionProjection([collection], snapshot.transactions, 1000), 1100);
  const payload = { date, type: "income", description: "More", amount: 125, category: "Fund",
    walletId: "mock-cash", toWalletId: "", collectionId: collection.id };
  snapshot = await ledger.apply("income", "create_collected_income", payload);
  assert.equal(snapshot.wallets[0].balance, 1125);
  assert.equal(collectionTotal(collection, snapshot.transactions), 225);
  assert.equal(collectionProjection([collection], snapshot.transactions, 1125), 1125);
  assert.match(renderCollection(collection, snapshot.transactions, true, 0), /₱25 above goal/);
  assert.equal((await ledger.apply("income", "create_collected_income", payload)).wallets[0].balance, 1125);
  await assert.rejects(ledger.apply("stale", "set_transaction_collection", {
    transactionId: "mock-income", collectionId: "", expectedCollectionId: "", reason: "Correction",
  }), /changed/);
  snapshot = await ledger.apply("void", "void_transaction", {
    transactionId: "mock-income", reason: "Mistake", expectedAmount: 100, expectedEditCount: 0,
  });
  assert.equal(collectionTotal(collection, snapshot.transactions), 125);
});

test("archiving excludes goals and blocks new links; deletion requires no linked transactions", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("lifecycle-create", "create_collection", { title: "Fund", target: 200 });
  let collection = snapshot.collections![0];
  const expected = () => ({ collectionId: collection.id, expectedTitle: collection.title, expectedTarget: collection.target,
    expectedArchived: Boolean(collection.archived), reason: "Finished" });
  snapshot = await ledger.apply("lifecycle-link", "set_transaction_collection", {
    transactionId: "mock-income", collectionId: collection.id, expectedCollectionId: "", reason: "Contribution",
  });
  await assert.rejects(ledger.apply("lifecycle-delete-linked", "delete_collection", expected()), /Unlink/);
  snapshot = await ledger.apply("lifecycle-archive", "set_collection_archived", { ...expected(), archived: true });
  collection = snapshot.collections![0];
  assert.equal(collectionProjection([collection], snapshot.transactions, 1000), 1000);
  assert.match(renderCollection(collection, snapshot.transactions, true, 0, true), />Archived</);
  await assert.rejects(ledger.apply("lifecycle-new-income", "create_collected_income", {
    date, type: "income", description: "Late", amount: 10, category: "Fund",
    walletId: "mock-cash", toWalletId: "", collectionId: collection.id,
  }), /active collection/);
  snapshot = await ledger.apply("lifecycle-restore", "set_collection_archived", { ...expected(), archived: false });
  collection = snapshot.collections![0];
  assert.equal(collectionProjection([collection], snapshot.transactions, 1000), 1100);
  snapshot = await ledger.apply("lifecycle-void", "void_transaction", {
    transactionId: "mock-income", reason: "Mistake", expectedAmount: 100, expectedEditCount: 0,
  });
  await assert.rejects(ledger.apply("lifecycle-delete-void", "delete_collection", expected()), /Unlink/);
  const complete = { ...collection, archived: true, target: 50 };
  assert.match(renderCollection(complete, [{ ...snapshot.transactions.find((t) => t.id === "mock-income")!, void: undefined }], true, 0, true), />Complete</);

  snapshot = await ledger.apply("empty-create", "create_collection", { title: "Empty", target: null });
  const empty = snapshot.collections!.find((item) => item.title === "Empty")!;
  snapshot = await ledger.apply("empty-delete", "delete_collection", { collectionId: empty.id, expectedTitle: empty.title,
    expectedTarget: empty.target, expectedArchived: false, reason: "Created by mistake" });
  assert.equal(snapshot.collections!.some((item) => item.id === empty.id), false);
});

test("collections can add and remove goals without affecting the projection of other goals", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("no-goal", "create_collection", { title: "Open fund", target: null });
  let collection = snapshot.collections![0];
  assert.equal(collection.target, null);
  assert.equal(collectionProjection([collection], snapshot.transactions, 1000), 1000);
  const card = renderCollection(collection, snapshot.transactions, true, 0);
  assert.doesNotMatch(card, /No goal/);
  assert.doesNotMatch(card, /role="progressbar"|Goal reached|needed/);
  snapshot = await ledger.apply("add-goal", "edit_collection", {
    collectionId: collection.id, title: collection.title, target: 200, reason: "Set goal",
    expectedTitle: collection.title, expectedTarget: null,
  });
  collection = snapshot.collections![0];
  assert.equal(collectionProjection([collection], snapshot.transactions, 1000), 1200);
  await assert.rejects(ledger.apply("stale-goal", "edit_collection", {
    collectionId: collection.id, title: collection.title, target: null, reason: "Remove goal",
    expectedTitle: collection.title, expectedTarget: null,
  }), /changed/);
  snapshot = await ledger.apply("remove-goal", "edit_collection", {
    collectionId: collection.id, title: collection.title, target: null, reason: "Remove goal",
    expectedTitle: collection.title, expectedTarget: 200,
  });
  assert.equal(snapshot.collections![0].target, null);
  await assert.rejects(ledger.apply("zero-goal", "create_collection", { title: "Invalid", target: 0 }), /target/);
});

test("receipt file signatures identify supported formats", () => {
  assert.equal(receiptType(new TextEncoder().encode("%PDF-test")), null);
  assert.equal(receiptType(Uint8Array.from([0xff, 0xd8, 0xff])), "image/jpeg");
  assert.equal(receiptType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(receiptType(new TextEncoder().encode("RIFF0000WEBP")), "image/webp");
  assert.equal(receiptType(new TextEncoder().encode("RIFF")), null);
  assert.equal(receiptType(new TextEncoder().encode("<svg>")), null);
});

test("mock receipts preserve balances, track changes and retry idempotently", async () => {
  const ledger = new MockLedger();
  const pngHeader = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const file = new File([pngHeader, "first"], "receipt.png", { type: "image/png" });
  const first = await ledger.setReceipt("receipt-1", "mock-income", { file });
  const transaction = first.transactions.find((entry) => entry.id === "mock-income")!;
  assert.equal(first.wallets[0].balance, 1000);
  assert.equal(transaction.hasReceipt, true);
  assert.equal(transaction.editHistory[0].description, "Receipt added");
  assert.equal(transaction.editHistory[0].kind, "receipt");
  assert.equal((await ledger.getReceipt(transaction.id)).name, "mock-income.png");
  assert.equal((await ledger.setReceipt("receipt-1", transaction.id, { file })).transactions
    .find((entry) => entry.id === transaction.id)?.editHistory.length, 1);
  await assert.rejects(ledger.setReceipt("receipt-1", transaction.id, {
    file: new File([pngHeader, "other"], "receipt.png", { type: "image/png" }),
  }), /already used/);
  const replacement = new File([pngHeader, "replacement"], "replacement.png", { type: "image/png" });
  const second = await ledger.setReceipt("receipt-2", transaction.id, {
    file: replacement,
    reason: "Wrong receipt",
  });
  assert.equal(second.transactions.find((entry) => entry.id === transaction.id)?.editHistory[1].description, "Receipt changed: Wrong receipt");
  assert.equal((await ledger.getReceipt(transaction.id)).name, "mock-income.png");
  assert.deepEqual(await (await ledger.getReceipt(transaction.id)).blob.arrayBuffer(), await replacement.arrayBuffer());
  const firstVersion = transaction.editHistory[0].receiptVersionId!;
  assert.equal((await ledger.getReceipt(transaction.id, firstVersion)).name, "mock-income.png");
  assert.deepEqual(await (await ledger.getReceipt(transaction.id, firstVersion)).blob.arrayBuffer(), await file.arrayBuffer());
  await assert.rejects(ledger.getReceipt("another-transaction", firstVersion), /not found/);
  await assert.rejects(ledger.setReceipt("no-reason", transaction.id, { file }), /reason/);
  await assert.rejects(ledger.setReceipt("bad-file", transaction.id, {
    file: new File(["not an image"], "receipt.png", { type: "image/png" }),
  }), /does not match/);
  await assert.rejects(ledger.setReceipt("pdf", transaction.id, {
    file: new File(["%PDF-test"], "receipt.pdf", { type: "application/pdf" }),
  }), /Choose a JPEG, PNG or WebP/);
  await assert.rejects(ledger.setReceipt("disguised-pdf", transaction.id, {
    file: new File(["%PDF-test"], "receipt.png", { type: "image/png" }),
  }), /does not match/);
});

test("amount edits are rejected when the transaction changed since it was shown", async () => {
  const ledger = new MockLedger();
  const first = await ledger.apply("amount-1", "edit_transaction", {
    transactionId: "mock-income", amount: 150, reason: "Correct", expectedAmount: 100,
  });
  assert.equal(first.transactions.find((entry) => entry.id === "mock-income")!.amount, 150);
  await assert.rejects(ledger.apply("amount-2", "edit_transaction", {
    transactionId: "mock-income", amount: 120, reason: "Also correct", expectedAmount: 100,
  }), /changed/);
  // A retry of the same request returns the original result instead of failing.
  const replay = await ledger.apply("amount-1", "edit_transaction", {
    transactionId: "mock-income", amount: 150, reason: "Correct", expectedAmount: 100,
  });
  assert.equal(replay.transactions.find((entry) => entry.id === "mock-income")!.amount, 150);
});

test("mock receipts enforce the 10 MB limit", async () => {
  const ledger = new MockLedger();
  const bytes = new Uint8Array(MAX_RECEIPT_BYTES);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const atLimit = new File([bytes], "limit.png", { type: "image/png" });
  assert.equal((await ledger.setReceipt("at-limit", "mock-income", { file: atLimit }))
    .transactions.find((entry) => entry.id === "mock-income")?.hasReceipt, true);
  const tooLarge = new File([bytes, "x"], "large.png", { type: "image/png" });
  await assert.rejects(ledger.setReceipt("over-limit", "mock-income", { file: tooLarge, reason: "Replace" }), /10 MB/);
});

test("development and loopback hosts always use the mock ledger", () => {
  for (const host of ["localhost", "LOCALHOST", "demo.localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]"]) {
    assert.equal(isMockEnvironment(false, host), true);
  }
  assert.equal(isMockEnvironment(true, "example.com"), true);
  assert.equal(isMockEnvironment(false, "example.com"), false);
  assert.equal(isMockEnvironment(false, "localhost.example.com"), false);
});

test("mock changes are isolated, idempotent and reset with a new ledger", async () => {
  const ledger = new MockLedger();
  const payload = {
    date, type: "income", description: "Test income", amount: 25, category: "Test",
    walletId: "mock-cash", toWalletId: "",
  };
  const result = await ledger.apply("request", "create_transaction", payload);
  assert.equal(result.wallets[0].balance, 1025);
  assert.equal((await ledger.apply("request", "create_transaction", payload)).wallets[0].balance, 1025);
  await assert.rejects(ledger.apply("request", "create_transaction", { ...payload, amount: 1 }), /already used/);
  result.wallets[0].balance = 0;
  assert.equal((await ledger.load()).wallets[0].balance, 1025);
  assert.equal((await new MockLedger().load()).wallets[0].balance, 1000);
});

test("mock account, wallet and transaction edits update balances and history", async () => {
  const ledger = new MockLedger();
  await ledger.apply("account", "create_account", {
    position: "Auditor", date, amounts: [{ type: "Cash", balance: 50 }],
  });
  let snapshot = await ledger.apply("wallet", "add_wallet", {
    position: "Auditor", type: "GCash", balance: 10, date,
  });
  const auditorCash = snapshot.wallets.find((wallet) => wallet.name === "Auditor Cash")!;
  const gcash = snapshot.wallets.find((wallet) => wallet.name === "Auditor GCash")!;
  snapshot = await ledger.apply("transfer", "create_transaction", {
    date, type: "transfer", description: "Test transfer", amount: 5, category: "",
    walletId: auditorCash.id, toWalletId: gcash.id,
  });
  const transfer = snapshot.transactions.at(-1)!;
  snapshot = await ledger.apply("edit", "edit_transaction", {
    transactionId: transfer.id, amount: 8, reason: "Correction",
  });
  assert.equal(snapshot.wallets.find((wallet) => wallet.id === auditorCash.id)?.balance, 42);
  assert.equal(snapshot.wallets.find((wallet) => wallet.id === gcash.id)?.balance, 18);
  assert.equal(snapshot.transactions.at(-1)?.editHistory[0].description, "Correction");
  await assert.rejects(ledger.apply("zero", "edit_transaction", {
    transactionId: transfer.id, amount: 0, reason: "Invalid",
  }), /greater than zero/);
});

test("mock ledger creates an uncategorized transaction and records category edits", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("uncategorized", "create_transaction", {
    date, type: "income", description: "Test income", amount: 25, category: "", walletId: "mock-cash", toWalletId: "",
  });
  const transaction = snapshot.transactions.at(-1)!;
  assert.equal(transaction.category, undefined);
  snapshot = await ledger.apply("category", "edit_transaction", {
    transactionId: transaction.id, category: "Dues", expectedCategory: null, reason: "Classification",
  });
  const updated = snapshot.transactions.at(-1)!;
  assert.equal(updated.category, "Dues");
  assert.equal(updated.editHistory.at(-1)?.kind, "category");
  assert.equal(updated.editHistory.at(-1)?.category, "Dues");
  await assert.rejects(ledger.apply("stale-category", "edit_transaction", {
    transactionId: transaction.id, category: null, expectedCategory: null, reason: "Wrong",
  }), /changed/);
  snapshot = await ledger.apply("clear-category", "edit_transaction", {
    transactionId: transaction.id, category: null, expectedCategory: "Dues", reason: "Remove classification",
  });
  assert.equal(snapshot.transactions.at(-1)?.category, undefined);
  assert.equal(snapshot.transactions.at(-1)?.editHistory.at(-1)?.category, null);
});

test("mock ledger renames transactions and rejects stale titles", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("titled", "create_transaction", {
    date, type: "income", description: "Dues", amount: 25, category: "", walletId: "mock-cash", toWalletId: "",
  });
  const transaction = snapshot.transactions.at(-1)!;
  snapshot = await ledger.apply("rename", "edit_transaction", {
    transactionId: transaction.id, title: "Membership dues", expectedTitle: "Dues", reason: "Clearer name",
  });
  const renamed = snapshot.transactions.at(-1)!;
  assert.equal(renamed.description, "Membership dues");
  assert.equal(renamed.amount, 25);
  assert.equal(renamed.editHistory.at(-1)?.kind, "title");
  assert.equal(renamed.editHistory.at(-1)?.titleValue, "Membership dues");
  await assert.rejects(ledger.apply("stale-title", "edit_transaction", {
    transactionId: transaction.id, title: "Other", expectedTitle: "Dues", reason: "Stale",
  }), /changed/);
});

test("mock ledger moves transactions to another date and rejects stale dates", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("dated", "create_transaction", {
    date, type: "income", description: "Dues", amount: 25, category: "", walletId: "mock-cash", toWalletId: "",
  });
  const transaction = snapshot.transactions.at(-1)!;
  const target = date === "2026-08-01" ? "2026-08-02" : "2026-08-01";
  snapshot = await ledger.apply("move", "edit_transaction", {
    transactionId: transaction.id, date: target, expectedDate: date, reason: "Wrong day",
  });
  const moved = snapshot.transactions.find((entry) => entry.id === transaction.id)!;
  assert.equal(moved.date, target);
  assert.equal(moved.amount, 25);
  assert.equal(moved.editHistory.at(-1)?.kind, "date");
  assert.equal(moved.editHistory.at(-1)?.dateValue, target);
  await assert.rejects(ledger.apply("stale-date", "edit_transaction", {
    transactionId: transaction.id, date, expectedDate: date, reason: "Stale",
  }), /changed/);
});

test("retries transaction creation and receipt upload without creating duplicates", async () => {
  class RetryLedger extends MockLedger {
    creationIds: string[] = [];
    receiptIds: string[] = [];
    async apply(requestId: string, action: LedgerAction, payload: Record<string, unknown>) {
      this.creationIds.push(requestId);
      const snapshot = await super.apply(requestId, action, payload);
      if (this.creationIds.length === 1) throw new LedgerRequestError("Connection lost.", true);
      return snapshot;
    }
    async setReceipt(requestId: string, transactionId: string, input: ReceiptInput) {
      this.receiptIds.push(requestId);
      if (this.receiptIds.length === 1) throw new LedgerRequestError("Connection lost.", true);
      return super.setReceipt(requestId, transactionId, input);
    }
  }
  const ledger = new RetryLedger();
  const file = new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], "receipt.png", { type: "image/png" });
  const creation = new TransactionReceiptCreation(ledger, "create_transaction", {
    date, type: "income", description: "With receipt", amount: 25, category: "", walletId: "mock-cash", toWalletId: "",
  }, file);
  await assert.rejects(creation.save(() => {}), /Connection lost/);
  assert.equal(creation.transactionCreated, false);
  await assert.rejects(creation.save(() => {}), /Connection lost/);
  assert.equal(creation.transactionCreated, true);
  const snapshot = await creation.save(() => {});
  assert.equal(ledger.creationIds.length, 2);
  assert.equal(ledger.creationIds[0], ledger.creationIds[1]);
  assert.equal(ledger.receiptIds[0], ledger.receiptIds[1]);
  assert.equal(snapshot.transactions.filter((transaction) => transaction.description === "With receipt").length, 1);
  assert.equal(snapshot.transactions.find((transaction) => transaction.description === "With receipt")?.hasReceipt, true);
});

test("refuses to upload if the server does not confirm the requested transaction ID", async () => {
  class UnconfirmedLedger extends MockLedger {
    async apply() { return this.load(); }
    async setReceipt(): Promise<never> { throw new Error("Unexpected receipt upload"); }
  }
  const file = new File(["receipt"], "receipt.png", { type: "image/png" });
  const creation = new TransactionReceiptCreation(new UnconfirmedLedger(), "create_transaction", {}, file);
  await assert.rejects(creation.save(() => {}), /did not confirm the transaction ID/);
  assert.equal(creation.transactionCreated, false);
});

test("retries a collected income receipt with a replacement after a known failure", async () => {
  class ReceiptFailureLedger extends MockLedger {
    receiptIds: string[] = [];
    async setReceipt(requestId: string, transactionId: string, input: ReceiptInput) {
      this.receiptIds.push(requestId);
      if (this.receiptIds.length === 1) throw new LedgerRequestError("Bad file.", false);
      return super.setReceipt(requestId, transactionId, input);
    }
  }
  const ledger = new ReceiptFailureLedger();
  const initial = await ledger.apply("collection-for-receipt", "create_collection", { title: "Fund", target: 200 });
  const file = new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], "receipt.png", { type: "image/png" });
  const creation = new TransactionReceiptCreation(ledger, "create_collected_income", {
    date, type: "income", description: "Collected receipt", amount: 25, category: "",
    walletId: "mock-cash", toWalletId: "", collectionId: initial.collections![0].id,
  }, file);
  await assert.rejects(creation.save(() => {}), /Bad file/);
  assert.equal(creation.transactionCreated, true);
  creation.replaceReceipt(file);
  const snapshot = await creation.save(() => {});
  assert.notEqual(ledger.receiptIds[0], ledger.receiptIds[1]);
  const matches = snapshot.transactions.filter((transaction) => transaction.description === "Collected receipt");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].hasReceipt, true);
  assert.equal(matches[0].collectionId, initial.collections![0].id);
});

test("mock ledger rejects invalid dates and negative historical balances atomically", async () => {
  const ledger = new MockLedger();
  const payload = {
    date, type: "expense", description: "Test expense", amount: 900, category: "Test",
    walletId: "mock-cash", toWalletId: "",
  };
  await assert.rejects(ledger.apply("bad-date", "create_transaction", { ...payload, date: "2026-07-31" }), /Choose a date/);
  await ledger.apply("expense", "create_transaction", payload);
  const snapshot = await ledger.apply("income", "create_transaction", { ...payload, type: "income" });
  const opening = snapshot.transactions[0];
  await assert.rejects(ledger.apply("edit", "edit_transaction", {
    transactionId: opening.id, amount: 1, reason: "Correction",
  }), /historical wallet balance/);
  assert.equal((await ledger.load()).wallets[0].balance, 1000);
});

test("voids income and expense without losing the original and prevents later edits", async () => {
  const ledger = new MockLedger();
  for (const [type, expectedBalance] of [["income", 1000], ["expense", 1000]] as const) {
    const snapshot = await ledger.apply(`create-${type}`, "create_transaction", {
      date, type, description: `Test ${type}`, amount: 25, category: "Test", walletId: "mock-cash", toWalletId: "",
    });
    const transaction = snapshot.transactions.at(-1)!;
    const payload = { transactionId: transaction.id, reason: " Duplicate ", expectedAmount: 25, expectedEditCount: 0 };
    const voided = await ledger.apply(`void-${type}`, "void_transaction", payload);
    assert.equal(voided.wallets[0].balance, expectedBalance);
    assert.equal(voided.transactions.at(-1)?.amount, 25);
    assert.equal(voided.transactions.at(-1)?.void?.reason, "Duplicate");
    assert.equal((await ledger.apply(`void-${type}`, "void_transaction", payload)).wallets[0].balance, expectedBalance);
    await assert.rejects(ledger.apply(`edit-${type}`, "edit_transaction", {
      transactionId: transaction.id, amount: 30, reason: "Change",
    }), /Voided transactions/);
    await assert.rejects(ledger.apply(`again-${type}`, "void_transaction", payload), /already voided/);
  }
});

test("voids both sides of a transfer and rejects stale or unsafe voids", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("wallet", "add_wallet", {
    position: "Treasurer", type: "GCash", balance: 0, date,
  });
  const destination = snapshot.wallets.find((wallet) => wallet.type === "GCash")!;
  snapshot = await ledger.apply("transfer", "create_transaction", {
    date, type: "transfer", description: "Move", amount: 100, category: "", walletId: "mock-cash", toWalletId: destination.id,
  });
  const transfer = snapshot.transactions.at(-1)!;
  await ledger.apply("edit", "edit_transaction", { transactionId: transfer.id, amount: 80, reason: "Corrected" });
  const stale = { transactionId: transfer.id, reason: "Duplicate", expectedAmount: 100, expectedEditCount: 0 };
  await assert.rejects(ledger.apply("stale", "void_transaction", stale), /changed/);
  await ledger.apply("spend", "create_transaction", {
    date, type: "expense", description: "Spent", amount: 50, category: "Test", walletId: destination.id, toWalletId: "",
  });
  const payload = { ...stale, expectedAmount: 80, expectedEditCount: 1 };
  await assert.rejects(ledger.apply("unsafe", "void_transaction", payload), /historical wallet balance/);
  snapshot = await ledger.load();
  assert.equal(snapshot.wallets.find((wallet) => wallet.id === destination.id)?.balance, 30);
  assert.equal(snapshot.transactions.find((item) => item.id === transfer.id)?.void, undefined);
  await ledger.apply("refund", "create_transaction", {
    date, type: "income", description: "Return", amount: 50, category: "Test", walletId: destination.id, toWalletId: "",
  });
  await assert.rejects(ledger.apply("still-unsafe", "void_transaction", payload), /historical wallet balance/);
  const fresh = new MockLedger();
  snapshot = await fresh.apply("wallet", "add_wallet", { position: "Treasurer", type: "GCash", balance: 0, date });
  const freshDestination = snapshot.wallets.find((wallet) => wallet.type === "GCash")!;
  snapshot = await fresh.apply("transfer", "create_transaction", {
    date, type: "transfer", description: "Move", amount: 100, category: "", walletId: "mock-cash", toWalletId: freshDestination.id,
  });
  const freshTransfer = snapshot.transactions.at(-1)!;
  snapshot = await fresh.apply("void", "void_transaction", {
    transactionId: freshTransfer.id, reason: "Duplicate", expectedAmount: 100, expectedEditCount: 0,
  });
  assert.equal(snapshot.wallets.find((wallet) => wallet.id === "mock-cash")?.balance, 1000);
  assert.equal(snapshot.wallets.find((wallet) => wallet.id === freshDestination.id)?.balance, 0);
});

test("collection people set the goal, track each person, and keep sponsor money separate", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("people-create", "create_collection", {
    title: "Shirts", target: null, acceptsSponsors: true,
    members: [{ name: "Ana", goal: 100 }, { name: " Ben ", goal: 150.5 }],
  });
  let collection = snapshot.collections![0];
  assert.equal(collection.target, 250.5);
  const [ana, ben] = collection.members!;
  assert.equal(ben.name, "Ben");

  snapshot = await ledger.apply("people-link", "set_transaction_collection", {
    transactionId: "mock-income", collectionId: collection.id, memberId: ana.id,
    expectedCollectionId: "", expectedMemberId: "", reason: "Paid",
  });
  snapshot = await ledger.apply("people-sponsor", "create_collected_income", {
    date: snapshot.transactions.find((entry) => entry.id === "mock-income")!.date, type: "income",
    description: "Sponsor", amount: 40, category: "", walletId: "mock-cash", toWalletId: "",
    collectionId: collection.id, memberId: "",
  });
  collection = snapshot.collections![0];
  assert.equal(memberTotal(collection, snapshot.transactions, ana.id), 100);
  assert.equal(memberTotal(collection, snapshot.transactions, ben.id), 0);
  assert.equal(memberTotal(collection, snapshot.transactions), 40);
  assert.equal(collectionTotal(collection, snapshot.transactions), 140);
  const card = renderCollection(collection, snapshot.transactions, true, 0);
  assert.match(card, />1 of 2 paid</);
  assert.match(card, />Sponsors</);
  assert.match(card, /Ana · /);

  snapshot = await ledger.apply("people-move", "set_transaction_collection", {
    transactionId: "mock-income", collectionId: collection.id, memberId: ben.id,
    expectedCollectionId: collection.id, expectedMemberId: ana.id, reason: "Wrong person",
  });
  assert.equal(memberTotal(collection, snapshot.transactions, ben.id), 100);
  collection = snapshot.collections![0];

  const edit = { collectionId: collection.id, title: collection.title, target: null, reason: "Change people",
    expectedTitle: collection.title, expectedTarget: collection.target };
  await assert.rejects(ledger.apply("people-remove-linked", "edit_collection", { ...edit, members: [ana] }), /cannot be removed/);
  snapshot = await ledger.apply("people-rename", "edit_collection", {
    ...edit, members: [{ ...ben, name: "Benjamin" }], acceptsSponsors: false,
  });
  assert.equal(snapshot.collections![0].target, 150.5);
  assert.equal(snapshot.collections![0].members![0].id, ben.id);
});

test("collections with people require a listed person unless sponsors are allowed", async () => {
  const ledger = new MockLedger();
  const snapshot = await ledger.apply("strict-create", "create_collection", {
    title: "Dues", target: null, members: [{ name: "Ana", goal: 50 }],
  });
  const collectionId = snapshot.collections![0].id;
  const link = { transactionId: "mock-income", collectionId, expectedCollectionId: "", expectedMemberId: "", reason: "Paid" };
  await assert.rejects(ledger.apply("strict-none", "set_transaction_collection", link), /Select a person/);
  await assert.rejects(ledger.apply("strict-unknown", "set_transaction_collection", { ...link, memberId: "nobody" }), /in this collection/);
});

test("pasted member lists are trimmed and validated", () => {
  assert.deepEqual(parseMemberNames(" Ana \r\n\nBen\n"), ["Ana", "Ben"]);
  assert.match(membersError([{ name: "Ana", goal: 1 }, { name: "ana", goal: 1 }])!, /more than once/);
  assert.match(membersError([{ name: "Ana", goal: 0 }])!, /above zero/);
  assert.match(membersError([{ name: "Ana", goal: Number.NaN }])!, /above zero/);
  assert.equal(membersError([{ name: "Ana", goal: 10.25 }]), null);
});

test("saves an optional note with a new transaction", async () => {
  const ledger = new MockLedger();
  const before = await ledger.load();
  const snapshot = await ledger.apply(crypto.randomUUID(), "create_transaction", {
    transactionId: "noted", date: before.transactions.at(-1)!.date, type: "income", description: "Dues",
    amount: 10, category: "Sample", walletId: "mock-cash", note: "  Paid in two parts  ",
  });
  assert.equal(snapshot.transactions.find((entry) => entry.id === "noted")?.note, "Paid in two parts");
});

test("edits and removes a note with history", async () => {
  const ledger = new MockLedger();
  const edit = (note: string, expectedNote: string) => ledger.apply(crypto.randomUUID(), "edit_transaction", {
    transactionId: "mock-income", note, expectedNote, reason: "Details",
  });
  await edit("Paid at the booth", "");
  const transaction = (await edit("", "Paid at the booth")).transactions.find((entry) => entry.id === "mock-income")!;
  assert.equal(transaction.note, undefined);
  assert.deepEqual(transaction.editHistory.map((entry) => entry.noteValue), ["Paid at the booth", null]);
  await assert.rejects(edit("", ""), /different/);
});

const open = (name: string) => ({ name, goal: null });

test("a collection without set amounts records what each person paid", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("open-create", "create_collection", { title: "Registration", target: null, members: [open("Ana"), open("Ben")] });
  const collectionId = snapshot.collections![0].id;
  assert.equal(snapshot.collections![0].target, null);
  const pay = (id: string, amount: number, person: Record<string, string>) => ledger.apply(id, "create_collected_income", {
    transactionId: id, date, type: "income", description: "Registration", amount, category: "Fees",
    walletId: "mock-cash", toWalletId: "", collectionId, ...person,
  });
  await pay("p1", 350, { memberName: "Cara" });
  await pay("p2", 350, { memberName: "  ana " });
  snapshot = await pay("p3", 200, {});
  const collection = snapshot.collections![0];
  assert.deepEqual(collection.members!.map((member) => member.name), ["Ana", "Ben", "Cara"]);
  assert.equal(collectionTotal(collection, snapshot.transactions), 900);
  const card = renderCollection(collection, snapshot.transactions, false, 0);
  assert.match(card, /3 paid/);
  assert.match(card, /1 person × ₱200/);
  assert.match(card, /2 people × ₱350/);
  assert.doesNotMatch(card, />Ben</);
  assert.doesNotMatch(card, /money-of/);
});

test("set amounts are all given or all left empty, and typed names need an open collection", async () => {
  assert.match(membersError([{ name: "Ana", goal: 5 }, open("Ben")], true)!, /Give everyone an amount/);
  assert.match(membersError([open("Ana")])!, /above zero/);
  const ledger = new MockLedger();
  const snapshot = await ledger.apply("set-create", "create_collection", { title: "Dues", target: null, members: [{ name: "Ana", goal: 50 }] });
  await assert.rejects(ledger.apply("set-typed", "set_transaction_collection", {
    transactionId: "mock-income", collectionId: snapshot.collections![0].id, expectedCollectionId: "", expectedMemberId: "",
    memberName: "Zed", reason: "Paid",
  }), /in this collection/);
});

test("linked expenses count as spent and leave the collected total and goal alone", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("spend-create", "create_collection", { title: "Party", target: 500 });
  const collectionId = snapshot.collections![0].id;
  await ledger.apply("spend-income", "set_transaction_collection", {
    transactionId: "mock-income", collectionId, expectedCollectionId: "", reason: "Contribution",
  });
  snapshot = await ledger.apply("spend-new", "create_collected_income", {
    transactionId: "food", date, type: "expense", description: "Food", amount: 30, category: "Supplies",
    walletId: "mock-cash", toWalletId: "", collectionId,
  });
  const collection = snapshot.collections![0];
  assert.equal(snapshot.wallets[0].balance, 970);
  assert.equal(collectionTotal(collection, snapshot.transactions), 100);
  assert.equal(collectionSpent(collection, snapshot.transactions), 30);
  assert.equal(collectionProjection([collection], snapshot.transactions, 970), 1370);
  assert.match(renderCollection(collection, snapshot.transactions, false, 0), /Net <strong>₱70</);
  assert.deepEqual(toPublicLedger(snapshot).collections, [{ title: "Party", total: 100, spent: 30, returned: 0, target: 500 }]);
});

test("payments without names are grouped by amount, and a missing goal is not mentioned", () => {
  const collection = { id: "reg", title: "Registration", target: null, editHistory: [] };
  const paid = [350, 350, 200].map((amount, index) => ({ id: `n${index}`, date, type: "income" as const, amount,
    initialAmount: amount, description: "Fee", editHistory: [], collectionId: "reg" }));
  const card = renderCollection(collection, paid, false, 0);
  assert.match(card, /3 paid/);
  assert.match(card, /2 people × ₱350/);
  assert.match(card, /1 person × ₱200/);
  assert.doesNotMatch(card, /goal/i);
});

test("money returned to someone who overpaid comes off what they paid and off the goal", async () => {
  const ledger = new MockLedger();
  let snapshot = await ledger.apply("over-create", "create_collection", { title: "Dues", target: null, members: [{ name: "Ana", goal: 50 }] });
  const id = snapshot.collections![0].id;
  const memberId = snapshot.collections![0].members![0].id;
  const record = (request: string, type: string, amount: number, person: Record<string, string>) => ledger.apply(request, "create_collected_income", {
    transactionId: request, date, type, description: request, amount, category: "Dues", walletId: "mock-cash", toWalletId: "", collectionId: id, ...person,
  });
  await record("over-paid", "income", 80, { memberId });
  snapshot = await record("over-back", "expense", 30, { memberId });
  const collection = snapshot.collections![0];
  assert.equal(memberTotal(collection, snapshot.transactions, memberId), 50);
  assert.equal(collectionTotal(collection, snapshot.transactions), 80);
  assert.equal(collectionSpent(collection, snapshot.transactions), 30);
  const card = renderCollection(collection, snapshot.transactions, false, 0);
  assert.match(card, /1 of 1 paid/);
  assert.match(card, /₱0 needed/);
  assert.match(card, /Returned to Ana/);
  assert.deepEqual(toPublicLedger(snapshot).collections, [{ title: "Dues", total: 80, spent: 30, returned: 30, target: 50 }]);
});

// The database keeps note edits in their own table and does not count them when checking a void.
test("voids a transaction whose note was edited", async () => {
  const ledger = new MockLedger();
  await ledger.apply("amount", "edit_transaction", { transactionId: "mock-income", amount: 90, reason: "Corrected" });
  const snapshot = await ledger.apply("note", "edit_transaction", {
    transactionId: "mock-income", note: "Paid late", expectedNote: "", reason: "Added detail",
  });
  const transaction = snapshot.transactions.find((entry) => entry.id === "mock-income")!;
  assert.equal(transaction.editHistory.length, 2);
  assert.equal(voidEditCount(transaction), 1);
  const voided = await ledger.apply("void", "void_transaction", {
    transactionId: transaction.id, reason: "Duplicate", expectedAmount: 90, expectedEditCount: voidEditCount(transaction),
  });
  assert.equal(voided.transactions.find((entry) => entry.id === "mock-income")?.void?.reason, "Duplicate");
});
