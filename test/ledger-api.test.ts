import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { LedgerRequestError, parseLedgerSnapshot, receiptUploadFetch, SupabaseLedger } from "../src/ledger-api.ts";

const response = {
  canWrite: true,
  wallets: [{ id: "wallet", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 10, inactive: false }],
  transactions: [{
    id: "transaction", date: "2020-01-01", type: "income", description: "Dues", amount: 10, initialAmount: 10,
    walletId: "wallet", wallet: "Treasurer Cash", createdBy: "user", createdByPosition: "Treasurer",
    createdAt: "2020-01-01T00:00:00Z", editHistory: [],
  }],
};

// What a database without the flags migration answers.
const noFlags = (): Response => new Response(JSON.stringify({ code: "PGRST202", message: "Could not find the function" }),
  { status: 404, headers: { "Content-Type": "application/json" } });

test("loads and updates a ledger through the authenticated RPC contract", async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const client = createClient("https://example.supabase.co", "public-key", {
    global: {
      fetch: async (input, init) => {
        if (String(input).endsWith("/ledger_flags")) return noFlags();
        calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
        if (String(input).endsWith("/ledger_apply")) assert.ok(init?.signal instanceof AbortSignal);
        return new Response(JSON.stringify(response), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    },
  });
  const ledger = new SupabaseLedger(client);
  assert.equal((await ledger.load()).transactions[0].walletId, "wallet");
  assert.equal((await ledger.apply("request-id", "edit_transaction", { transactionId: "transaction", amount: 5 })).canWrite, true);
  assert.match(calls[0].url, /\/rpc\/ledger_snapshot$/);
  assert.match(calls[1].url, /\/rpc\/ledger_apply$/);
  assert.deepEqual(calls[1].body, {
    p_request_id: "request-id",
    p_action: "edit_transaction",
    p_payload: { transactionId: "transaction", amount: 5 },
  });
});

test("rejects malformed or inconsistent ledger responses", () => {
  assert.throws(() => parseLedgerSnapshot({ ...response, canWrite: "true" }), /invalid shape/);
  assert.throws(() => parseLedgerSnapshot({ ...response, wallets: [] }), /invalid wallet/);
  assert.throws(() => parseLedgerSnapshot({ ...response, transactions: [...response.transactions, response.transactions[0]] }), /duplicate transactions/);
});

test("parses collection links and rejects invalid references", () => {
  const data = { ...response, collectionsEnabled: true, officerPosition: "Treasurer",
    collections: [{ id: "fund", title: "Fund", target: 20, editHistory: [] }],
    transactions: [{ ...response.transactions[0], collectionId: "fund" }] };
  const snapshot = parseLedgerSnapshot(data);
  assert.equal(snapshot.officerPosition, "Treasurer");
  assert.equal(snapshot.transactions[0].collectionId, "fund");
  assert.throws(() => parseLedgerSnapshot({ ...data, collections: [] }), /invalid collection/);
  assert.throws(() => parseLedgerSnapshot({ ...data, collections: [{ ...data.collections[0], target: 0 }] }), /collection target/);
  assert.throws(() => parseLedgerSnapshot({ ...data, collections: [{ ...data.collections[0], target: null }] }), /invalid amount/);
  assert.equal(parseLedgerSnapshot({ ...data, collectionGoalsOptional: true,
    collections: [{ ...data.collections[0], target: null }] }).collections![0].target, null);
  assert.throws(() => parseLedgerSnapshot({ ...data, collectionGoalsOptional: "yes" }), /goal capability/);
  assert.throws(() => parseLedgerSnapshot({ ...data, collectionLifecycleEnabled: true }), /archive state/);
  assert.equal(parseLedgerSnapshot({ ...data, collectionLifecycleEnabled: true,
    collections: [{ ...data.collections[0], archived: true }] }).collections![0].archived, true);
  assert.throws(() => parseLedgerSnapshot({ ...data, officerPosition: "" }), /officer position/);
});

test("parses void metadata and requires explicit backend support", () => {
  assert.equal(parseLedgerSnapshot(response).voidEnabled, false);
  const entry = {
    reason: "Duplicate", createdBy: "editor", createdByPosition: "Auditor", createdAt: "2026-12-24T00:00:00Z",
  };
  const snapshot = parseLedgerSnapshot({
    ...response, voidEnabled: true, transactions: [{ ...response.transactions[0], void: entry }],
  });
  assert.equal(snapshot.voidEnabled, true);
  assert.deepEqual(snapshot.transactions[0].void, entry);
  assert.throws(() => parseLedgerSnapshot({ ...response, voidEnabled: "yes" }), /void capability/);
  assert.throws(() => parseLedgerSnapshot({
    ...response, voidEnabled: true, transactions: [{ ...response.transactions[0], void: { ...entry, createdAt: "bad" } }],
  }), /void timestamp/);
  assert.throws(() => parseLedgerSnapshot({
    ...response, voidEnabled: true, transactions: [{ ...response.transactions[0], void: { reason: "Missing actor" } }],
  }), /invalid text/);
});

test("parses receipt capability and audit entries without changing older snapshots", () => {
  assert.equal(parseLedgerSnapshot(response).receiptsEnabled, false);
  const snapshot = parseLedgerSnapshot({
    ...response, receiptsEnabled: true,
    transactions: [{
      ...response.transactions[0], hasReceipt: true,
      editHistory: [{
        description: "Receipt added", amount: 10, kind: "receipt", receiptVersionId: "42", createdAt: "2026-12-24T00:00:00Z",
        createdBy: "editor", createdByPosition: "Auditor",
      }],
    }],
  });
  assert.equal(snapshot.receiptsEnabled, true);
  assert.equal(snapshot.transactions[0].hasReceipt, true);
  assert.equal(snapshot.transactions[0].editHistory[0].kind, "receipt");
  assert.equal(snapshot.transactions[0].editHistory[0].receiptVersionId, "42");
  assert.equal(snapshot.transactionReceiptCreationEnabled, false);
  assert.equal(snapshot.categoryEditsEnabled, false);
  const updated = parseLedgerSnapshot({ ...response, transactionReceiptCreationEnabled: true, categoryEditsEnabled: true });
  assert.equal(updated.transactionReceiptCreationEnabled, true);
  assert.equal(updated.categoryEditsEnabled, true);
  assert.throws(() => parseLedgerSnapshot({ ...response, transactionReceiptCreationEnabled: "yes" }), /transaction receipt capability/);
  assert.throws(() => parseLedgerSnapshot({ ...response, categoryEditsEnabled: "yes" }), /category edit capability/);
  const removedCategory = parseLedgerSnapshot({
    ...response, transactions: [{ ...response.transactions[0], editHistory: [{
      description: "Removed category", amount: 10, kind: "category", createdAt: "2026-12-24T00:00:00Z",
      createdBy: "editor", createdByPosition: "Auditor",
    }] }],
  });
  assert.equal(removedCategory.transactions[0].editHistory[0].category, null);
  assert.throws(() => parseLedgerSnapshot({ ...response, receiptsEnabled: "yes" }), /receipt capability/);
  assert.throws(() => parseLedgerSnapshot({
    ...response, transactions: [{ ...response.transactions[0], hasReceipt: "yes" }],
  }), /receipt information/);
});

test("sends a void request with its concurrency guards", async () => {
  let submitted: Record<string, unknown> | undefined;
  const client = createClient("https://example.supabase.co", "public-key", {
    global: { fetch: async (input, init) => {
      if (String(input).endsWith("/ledger_flags")) return noFlags();
      submitted = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ...response, voidEnabled: true }), { status: 200 });
    } },
  });
  await new SupabaseLedger(client).apply("request", "void_transaction", {
    transactionId: "transaction", reason: "Duplicate", expectedAmount: 10, expectedEditCount: 1,
  });
  assert.deepEqual(submitted, {
    p_request_id: "request", p_action: "void_transaction",
    p_payload: { transactionId: "transaction", reason: "Duplicate", expectedAmount: 10, expectedEditCount: 1 },
  });
});

test("sends receipts to the Edge Function and downloads the returned file", async () => {
  const calls: FormData[] = [];
  const client = createClient("https://example.supabase.co", "public-key", {
    global: { fetch: async (input, init) => {
      if (String(input).endsWith("/ledger_flags")) return noFlags();
      if (String(input).includes("/functions/v1/ledger-receipts")) {
        const form = init?.body as FormData;
        calls.push(form);
        if (form.get("action") === "view") {
          return new Response("image bytes", {
            headers: { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''receipt.png" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(response), { headers: { "Content-Type": "application/json" } });
    } },
  });
  const ledger = new SupabaseLedger(client);
  const file = new File(["image bytes"], "receipt.png", { type: "image/png" });
  await ledger.setReceipt("request", "transaction", { file, reason: "Correction" });
  assert.equal(calls[0].get("action"), "upload");
  assert.equal(calls[0].get("reason"), "Correction");
  const uploaded = calls[0].get("file");
  assert.ok(uploaded instanceof File);
  assert.equal(uploaded.name, "transaction.png");
  assert.equal(uploaded.type, "image/png");
  assert.equal(await uploaded.text(), "image bytes");
  const receipt = await ledger.getReceipt("transaction", "42");
  assert.equal(calls[1].get("versionId"), "42");
  assert.equal(receipt.name, "receipt.png");
  assert.equal(await receipt.blob.text(), "image bytes");
});

test("names uploaded images after the transaction regardless of their original filename", async () => {
  const uploads: File[] = [];
  const client = createClient("https://example.supabase.co", "public-key", {
    global: { fetch: async (input, init) => {
      if (String(input).endsWith("/ledger_flags")) return noFlags();
      if (String(input).includes("/functions/v1/ledger-receipts")) {
        const file = (init?.body as FormData).get("file");
        assert.ok(file instanceof File);
        uploads.push(file);
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(response), { headers: { "Content-Type": "application/json" } });
    } },
  });
  const ledger = new SupabaseLedger(client);
  for (const [type, extension] of [["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"]]) {
    await ledger.setReceipt("request", "transaction", { file: new File(["image bytes"], "original.pdf", { type }) });
    const uploaded = uploads[uploads.length - 1];
    assert.equal(uploaded.name, `transaction.${extension}`);
    assert.equal(uploaded.type, type);
    assert.equal(await uploaded.text(), "image bytes");
  }
  await assert.rejects(ledger.setReceipt("request", "transaction", {
    file: new File(["file"], "file.txt", { type: "text/plain" }),
  }), /Choose a JPEG/);
  await assert.rejects(ledger.setReceipt("request", "transaction", {
    file: new File(["%PDF-test"], "receipt.pdf", { type: "application/pdf" }),
  }), /Choose a JPEG, PNG or WebP/);
  assert.equal(uploads.length, 3);
});

test("reports actual receipt upload progress and waits for server confirmation", async (t) => {
  let sent!: () => void;
  let requestSent = new Promise<void>((resolve) => { sent = resolve; });
  let xhr!: FakeUpload;
  class FakeUpload {
    upload: {
      onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void;
      onload?: () => void;
    } = {};
    onload?: () => void;
    onerror?: () => void;
    onabort?: () => void;
    responseType = "";
    response = new Blob([JSON.stringify({ ok: true })], { type: "application/json" });
    status = 200;
    statusText = "OK";
    headers = new Headers();
    body?: FormData;
    url = "";
    open(method: string, url: string): void {
      assert.equal(method, "POST");
      this.url = url;
    }
    setRequestHeader(name: string, value: string): void { this.headers.set(name, value); }
    getAllResponseHeaders(): string { return "content-type: application/json\r\n"; }
    send(body: FormData): void { this.body = body; xhr = this; sent(); }
    abort(): void { this.onabort?.(); }
  }
  const originalXHR = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
  Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, value: FakeUpload });
  t.after(() => {
    if (originalXHR) Object.defineProperty(globalThis, "XMLHttpRequest", originalXHR);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => String(input).endsWith("/ledger_flags") ? noFlags()
    : new Response(JSON.stringify(response), { headers: { "Content-Type": "application/json" } }));
  const client = createClient("https://example.supabase.co", "public-key", {
    global: { fetch: receiptUploadFetch },
    accessToken: async () => "test-session-token",
  });
  const progress: (number | null)[] = [];
  let finished = false;
  const saving = new SupabaseLedger(client).setReceipt(
    "request", "transaction", { file: new File(["image bytes"], "receipt.png", { type: "image/png" }) },
    (percent) => progress.push(percent),
  ).then((snapshot) => { finished = true; return snapshot; });

  await requestSent;
  assert.match(xhr.url, /\/functions\/v1\/ledger-receipts$/);
  assert.equal(xhr.headers.get("apikey"), "public-key");
  assert.equal(xhr.headers.get("authorization"), "Bearer test-session-token");
  assert.equal(xhr.headers.has("content-type"), false);
  assert.equal(xhr.body?.get("requestId"), "request");
  xhr.upload.onprogress?.({ lengthComputable: false, loaded: 10, total: 0 });
  xhr.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 });
  xhr.upload.onload?.();
  assert.deepEqual(progress, [null, 25, 100]);
  assert.equal(finished, false);
  xhr.onload?.();
  assert.equal((await saving).canWrite, true);

  requestSent = new Promise<void>((resolve) => { sent = resolve; });
  const failing = new SupabaseLedger(client).setReceipt(
    "another-request", "transaction", { file: new File(["image bytes"], "receipt.png", { type: "image/png" }) },
    () => {},
  );
  await requestSent;
  xhr.status = 400;
  xhr.statusText = "Bad Request";
  xhr.response = new Blob([JSON.stringify({ error: "Receipt rejected." })], { type: "application/json" });
  xhr.onload?.();
  await assert.rejects(failing, (error) =>
    error instanceof LedgerRequestError && error.message === "Receipt rejected." && !error.outcomeUnknown);
});

test("surfaces database validation errors without treating them as successful writes", async () => {
  const client = createClient("https://example.supabase.co", "public-key", {
    global: {
      fetch: async () => new Response(JSON.stringify({ code: "P0001", message: "Balance would be negative." }), {
        status: 400, headers: { "Content-Type": "application/json" },
      }),
    },
  });
  await assert.rejects(new SupabaseLedger(client).apply("request-id", "edit_transaction", {}), (error) =>
    error instanceof LedgerRequestError && error.message === "Balance would be negative." && !error.outcomeUnknown,
  );
});

test("parses collection people and rejects invalid person references", () => {
  const person = { id: "ana", name: "Ana", goal: 20 };
  const fund = { id: "fund", title: "Fund", target: 20, editHistory: [], members: [person], acceptsSponsors: false };
  const data = { ...response, collectionsEnabled: true, collectionMembersEnabled: true, collections: [fund],
    transactions: [{ ...response.transactions[0], collectionId: "fund", collectionMemberId: "ana" }] };
  const snapshot = parseLedgerSnapshot(data);
  assert.equal(snapshot.collectionMembersEnabled, true);
  assert.deepEqual(snapshot.collections![0].members, [person]);
  assert.equal(snapshot.transactions[0].collectionMemberId, "ana");
  assert.throws(() => parseLedgerSnapshot({ ...data, collections: [{ ...fund, members: [] }] }), /invalid collection person/);
  assert.throws(() => parseLedgerSnapshot({ ...data, collections: [{ ...fund, members: [person, person] }] }), /duplicate people/);
  assert.throws(() => parseLedgerSnapshot({ ...data, collections: [{ ...fund, members: undefined }] }), /invalid collection people/);
});

test("adds flags to their transactions and saves them through their own function", async () => {
  const calls: string[] = [];
  const client = createClient("https://example.supabase.co", "public-key", {
    global: {
      fetch: async (input, init) => {
        const name = String(input).split("/rpc/")[1];
        calls.push(`${name} ${String(init?.body)}`);
        const body = name === "ledger_flags" ? [{ transactionId: "transaction", note: "Receipt to follow" }]
          : name === "ledger_set_flag" ? null : response;
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    },
  });
  const ledger = new SupabaseLedger(client);
  const snapshot = await ledger.load();
  assert.equal(snapshot.flagsEnabled, true);
  assert.equal(snapshot.transactions[0].flag, "Receipt to follow");
  calls.length = 0;
  await ledger.apply("request-id", "set_flag", { transactionId: "transaction", note: null });
  assert.equal(calls[0], 'ledger_set_flag {"p_transaction_id":"transaction","p_note":null}');
});
