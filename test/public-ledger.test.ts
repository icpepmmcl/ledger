import assert from "node:assert/strict";
import test from "node:test";
import { MockLedger, withPublicSamples } from "../src/mock-ledger.ts";
import { parsePublicLedger, toPublicLedger } from "../src/public-ledger-data.ts";

test("the public ledger leaves out names, positions, receipts and reasons", async () => {
  const snapshot = withPublicSamples(await new MockLedger().load());
  const output = JSON.stringify(toPublicLedger(snapshot));
  for (const secret of ["Sample person", "Treasurer", "Mock officer", "Private void reason", "hasReceipt", "editHistory", "createdBy", "members"]) {
    assert.ok(!output.includes(secret), `${secret} must not be public`);
  }
});

test("public balances are totalled per wallet type and collection totals skip voided payments", async () => {
  const data = toPublicLedger(withPublicSamples(await new MockLedger().load()));
  assert.deepEqual(data.wallets, [{ type: "Cash", balance: 1900 }]);
  assert.deepEqual(data.collections, [{ title: "Sample collection", total: 900, spent: 0, returned: 0, target: 1800 }]);
});

test("wallets of the same type are combined across accounts", () => {
  const { wallets } = parsePublicLedger({
    accounts: [
      { wallets: [{ type: "Cash", balance: 100.1 }, { type: "GCash", balance: 5 }] },
      { wallets: [{ type: "Cash", balance: 200.2 }] },
    ],
    collections: [],
    transactions: [],
  });
  assert.deepEqual(wallets, [{ type: "Cash", balance: 300.3 }, { type: "GCash", balance: 5 }]);
});

test("parsing drops unknown fields and rejects malformed responses", () => {
  const parsed = parsePublicLedger({
    accounts: [{ position: "Treasurer", wallets: [{ type: "Cash", balance: 1, position: "Treasurer" }] }],
    collections: [],
    transactions: [{ id: "a", date: "2026-12-01", type: "income", amount: 1, title: "T", category: null, collection: null, voided: false, createdBy: "x" }],
  });
  assert.ok(!JSON.stringify(parsed).includes("Treasurer"));
  assert.ok(!("createdBy" in parsed.transactions[0]));
  assert.throws(() => parsePublicLedger({ accounts: [] }));
});
