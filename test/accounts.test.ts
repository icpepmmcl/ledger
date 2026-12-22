import assert from "node:assert/strict";
import test from "node:test";
import { availableAccountPositions, createAccount, escapeHtml, visibleAccountPositions, ZERO_BALANCE_ERROR, type Wallet } from "../src/accounts.ts";

const existing: Wallet[] = [
  { id: "1", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 100 },
];

test("creates both wallets, including a zero balance", () => {
  const result = createAccount(existing, "  Auditor  ", 0, 250.5);
  assert.equal(result.wallets?.length, 3);
  assert.equal(result.wallets?.[0], existing[0]);
  assert.deepEqual(
    result.wallets?.slice(1).map(({ id: _id, ...wallet }) => wallet),
    [
      { name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 },
      { name: "Auditor GCash", position: "Auditor", type: "GCash", balance: 250.5 },
    ],
  );
  assert.notEqual(result.wallets?.[1].id, result.wallets?.[2].id);
  assert.equal(existing.length, 1);
});

test("rejects invalid positions, duplicate positions, and invalid amounts", () => {
  assert.ok(createAccount(existing, "  ", 0, 0).error);
  assert.ok(createAccount(existing, "Other|Position", 0, 0).error);
  assert.ok(createAccount(existing, " Treasurer ", 0, 0).error);
  assert.ok(createAccount(existing, "Auditor", -1, 0).error);
  assert.ok(createAccount(existing, "Auditor", 0, Number.NaN).error);
});

test("accepts each available position", () => {
  for (const position of ["President", "Secretary", "Treasurer", "Treasurer Secretariat", "Auditor"]) {
    assert.equal(createAccount([], position, 1, 0).wallets?.[0].position, position);
  }
  assert.ok(createAccount([], "Other", 0, 0).error);
});

test("requires a non-zero balance when creating or recreating an account", () => {
  const zeroWallet: Wallet = { id: "2", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 };
  assert.equal(createAccount([], "Auditor", 0, 0).error, ZERO_BALANCE_ERROR);
  assert.equal(createAccount([zeroWallet], "Auditor", 0, 0).error, ZERO_BALANCE_ERROR);
  assert.ok(createAccount([], "Auditor", 1, 0).wallets);
  assert.ok(createAccount([], "Auditor", 0, 1).wallets);
});

test("escapes account names for HTML text and attributes", () => {
  assert.equal(escapeHtml(`<"'&>`), "&lt;&quot;&#39;&amp;&gt;");
});

test("positions with zero balances are available again", () => {
  const wallets: Wallet[] = [
    ...existing,
    { id: "2", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 },
    { id: "3", name: "Auditor GCash", position: "Auditor", type: "GCash", balance: 0 },
  ];
  assert.deepEqual(availableAccountPositions(wallets), ["President", "Secretary", "Treasurer Secretariat", "Auditor"]);
  const everyPosition = ["President", "Secretary", "Treasurer", "Treasurer Secretariat", "Auditor"];
  assert.deepEqual(availableAccountPositions(everyPosition.map((position, index) => ({
    id: String(index), name: `${position} Cash`, position, type: "Cash", balance: 0,
  }))), everyPosition);
  assert.deepEqual(availableAccountPositions(everyPosition.map((position, index) => ({
    id: String(index), name: `${position} Cash`, position, type: "Cash", balance: 1,
  }))), []);
});

test("reuses zero-balance wallets when recreating an account", () => {
  const wallets: Wallet[] = [
    ...existing,
    { id: "2", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 },
    { id: "3", name: "Auditor GCash", position: "Auditor", type: "GCash", balance: 0 },
  ];
  const result = createAccount(wallets, "Auditor", 25, 50);
  assert.deepEqual(result.wallets, [
    existing[0],
    { ...wallets[1], balance: 25 },
    { ...wallets[2], balance: 50 },
  ]);
  assert.equal(wallets[1].balance, 0);
  assert.ok(createAccount(result.wallets!, "Auditor", 0, 0).error);
});

test("hides only cards where both wallets are zero", () => {
  const wallets: Wallet[] = [
    { id: "1", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 },
    { id: "2", name: "Auditor GCash", position: "Auditor", type: "GCash", balance: 0 },
    { id: "3", name: "Secretary Cash", position: "Secretary", type: "Cash", balance: 0 },
    { id: "4", name: "Secretary GCash", position: "Secretary", type: "GCash", balance: 5 },
    { id: "5", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 10 },
    { id: "6", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 0 },
  ];
  assert.deepEqual(visibleAccountPositions(wallets), ["Secretary", "Treasurer"]);
});
