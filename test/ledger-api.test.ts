import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { LedgerRequestError, parseLedgerSnapshot, SupabaseLedger } from "../src/ledger-api.ts";

const response = {
  canWrite: true,
  wallets: [{ id: "wallet", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 10, inactive: false }],
  transactions: [{
    id: "transaction", date: "2020-01-01", type: "income", description: "Dues", amount: 10, initialAmount: 10,
    walletId: "wallet", wallet: "Treasurer Cash", createdBy: "user", createdByPosition: "Treasurer",
    createdAt: "2020-01-01T00:00:00Z", editHistory: [],
  }],
};

test("loads and updates a ledger through the authenticated RPC contract", async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const client = createClient("https://example.supabase.co", "public-key", {
    global: {
      fetch: async (input, init) => {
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
