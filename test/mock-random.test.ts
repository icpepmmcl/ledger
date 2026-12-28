import assert from "node:assert/strict";
import test from "node:test";
import { MockLedger } from "../src/mock-ledger.ts";
import { withDemoRecords } from "../src/mock-demo.ts";
import { addMockTransactions } from "../src/mock-random.ts";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const receipt = async (): Promise<File> => new File([png], "receipt.png", { type: "image/png" });

test("random mock records cover every case, however often they are added", async () => {
  // Run against both starting ledgers, at the extremes of the random numbers and in between.
  for (const prepare of [undefined, withDemoRecords]) {
    for (const random of [() => 0, () => 0.999999, Math.random]) {
      const ledger = new MockLedger(prepare);
      const before = (await ledger.load()).transactions.length;
      await addMockTransactions(ledger, receipt, random);
      const snapshot = await addMockTransactions(ledger, receipt, random);
      const added = snapshot.transactions.slice(before);
      assert.ok(added.length > 60);
      for (const type of ["income", "expense", "transfer"]) assert.ok(added.some((entry) => entry.type === type));
      for (const kind of ["void", "flag", "note", "hasReceipt", "collectionMemberId"] as const) {
        assert.ok(added.some((entry) => entry[kind]), kind);
      }
      assert.ok(snapshot.collections!.some((collection) => collection.archived));
      assert.ok(snapshot.wallets.every((wallet) => wallet.balance >= 0));
    }
  }
});
