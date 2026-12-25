import assert from "node:assert/strict";
import test from "node:test";
import { groupByCollection, groupCountLabel, groupSummary, isGroupRun } from "../src/transaction-groups.ts";
import type { Transaction } from "../src/transaction-history.ts";

function transaction(id: string, collectionId?: string, amount = 100, voided = false): Transaction {
  return {
    id, date: "2026-08-03", type: "income", amount, initialAmount: amount, description: id, editHistory: [],
    ...(collectionId ? { collectionId } : {}),
    ...(voided ? { void: { reason: "Wrong", createdAt: "2026-08-03T00:00:00Z", createdBy: "u", createdByPosition: "Auditor" } } : {}),
  };
}

test("groups back-to-back transactions from the same collection and keeps the order", () => {
  const runs = groupByCollection([
    transaction("a", "uniform"), transaction("b", "uniform"), transaction("c", "uniform"),
    transaction("d"), transaction("e", "dues"), transaction("f", "uniform"),
  ]);
  assert.deepEqual(runs.map((run) => run.transactions.map((entry) => entry.id)), [["a", "b", "c"], ["d"], ["e"], ["f"]]);
  assert.deepEqual(runs.map(isGroupRun), [true, false, false, false]);
});

test("a different collection or a transaction without a collection breaks a run", () => {
  const runs = groupByCollection([
    transaction("a", "uniform"), transaction("b", "dues"), transaction("c", "dues"), transaction("d"), transaction("e"),
  ]);
  assert.deepEqual(runs.map((run) => run.transactions.length), [1, 2, 1, 1]);
  assert.deepEqual(runs.map(isGroupRun), [false, true, false, false]);
  assert.equal(runs[2].collectionId, null);
});

test("summarises a group without counting voided amounts in the total", () => {
  const summary = groupSummary([transaction("a", "u", 100.1), transaction("b", "u", 200.2), transaction("c", "u", 500, true)]);
  assert.equal(summary.count, 3);
  assert.equal(summary.total, 300.3);
  assert.equal(groupCountLabel(1), "1 payment");
  assert.equal(groupCountLabel(3), "3 payments");
  assert.deepEqual(groupByCollection([]), []);
});
