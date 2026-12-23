import assert from "node:assert/strict";
import test from "node:test";
import { addAccountWallet as addWithCatalog, availableAccountPositions as availableWithCatalog, createAccount as createWithCatalog, escapeHtml, visibleAccountPositions, ZERO_BALANCE_ERROR, type Wallet } from "../src/accounts.ts";
import type { Catalog } from "../src/catalog.ts";

const catalog: Catalog = {
  positions: ["President", "Secretary", "Treasurer", "Treasurer Secretariat", "Auditor"],
  walletTypes: ["Cash", "GCash", "Maya", "GoTyme", "Maribank", "BDO", "VYBE", "DiskarTech"],
};
const availableAccountPositions = (wallets: readonly Wallet[], options = catalog) => availableWithCatalog(wallets, options);
const createAccount = (wallets: Wallet[], position: string, amounts: Parameters<typeof createWithCatalog>[2], options = catalog) =>
  createWithCatalog(wallets, position, amounts, options);
const addAccountWallet = (wallets: readonly Wallet[], position: string, type: string, balance: number, options = catalog) =>
  addWithCatalog(wallets, position, type, balance, options);

const existing: Wallet[] = [
  { id: "1", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 100 },
];

test("adds a wallet to a visible account without changing existing wallets", () => {
  const result = addAccountWallet(existing, "Treasurer", "Maya", 25.5);
  assert.equal(result.wallets?.[0], existing[0]);
  assert.deepEqual(result.wallets?.[1], result.wallet);
  assert.deepEqual({ ...result.wallet, id: "new" }, {
    id: "new", name: "Treasurer Maya", position: "Treasurer", type: "Maya", balance: 25.5,
  });
  assert.equal(existing.length, 1);
  assert.equal(addAccountWallet(existing, "Treasurer", "BDO", 0).wallet?.balance, 0);
});

test("reactivates an inactive wallet and rejects invalid additions", () => {
  const inactive: Wallet = { id: "2", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 0, inactive: true };
  const result = addAccountWallet([...existing, inactive], "Treasurer", "GCash", 12);
  assert.equal(result.wallet?.id, inactive.id);
  assert.equal(result.wallet?.inactive, undefined);
  assert.equal(result.wallet?.balance, 12);
  assert.ok(addAccountWallet(existing, "Treasurer", "Cash", 1).error);
  assert.ok(addAccountWallet(existing, "Auditor", "Maya", 1).error);
  assert.ok(addAccountWallet(existing, "Treasurer", "Maya", -1).error);
  assert.ok(addAccountWallet(existing, "Treasurer", "Maya", NaN).error);
  assert.ok(addAccountWallet(existing, "Treasurer", "Maya", 0.001).error);
});

test("creates selected wallets, including a zero-balance Cash wallet", () => {
  const result = createAccount(existing, "  Auditor  ", [{ type: "Cash", balance: 0 }, { type: "Maya", balance: 250.5 }]);
  assert.equal(result.wallets?.length, 3);
  assert.equal(result.wallets?.[0], existing[0]);
  assert.deepEqual(
    result.wallets?.slice(1).map(({ id: _id, ...wallet }) => wallet),
    [
      { name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 },
      { name: "Auditor Maya", position: "Auditor", type: "Maya", balance: 250.5 },
    ],
  );
  assert.notEqual(result.wallets?.[1].id, result.wallets?.[2].id);
  assert.equal(existing.length, 1);
});

test("rejects invalid positions, duplicate positions, and invalid amounts", () => {
  const cash = [{ type: "Cash" as const, balance: 1 }];
  assert.ok(createAccount(existing, "  ", cash).error);
  assert.ok(createAccount(existing, "Other|Position", cash).error);
  assert.ok(createAccount(existing, " Treasurer ", cash).error);
  assert.ok(createAccount(existing, "Auditor", [{ type: "Cash", balance: -1 }]).error);
  assert.ok(createAccount(existing, "Auditor", [{ type: "Cash", balance: Number.NaN }]).error);
  assert.ok(createAccount(existing, "Auditor", [{ type: "Cash", balance: 0.001 }]).error);
  assert.ok(createAccount(existing, "Auditor", [{ type: "Cash", balance: 100_000_000_000_000 }]).error);
  assert.ok(createAccount(existing, "Auditor", [{ type: "Maya", balance: 1 }]).error);
  assert.ok(createAccount(existing, "Auditor", [...cash, ...cash]).error);
});

test("accepts each available position", () => {
  for (const position of ["President", "Secretary", "Treasurer", "Treasurer Secretariat", "Auditor"]) {
    assert.equal(createAccount([], position, [{ type: "Cash", balance: 1 }]).wallets?.[0].position, position);
  }
  assert.ok(createAccount([], "Other", [{ type: "Cash", balance: 1 }]).error);
});

test("validates positions and wallet types against the supplied catalog", () => {
  const updated = { positions: ["Coordinator"], walletTypes: ["Cash", "New Bank"] };
  assert.deepEqual(availableAccountPositions([], updated), ["Coordinator"]);
  const result = createAccount([], "Coordinator", [{ type: "Cash", balance: 1 }, { type: "New Bank", balance: 2 }], updated);
  assert.equal(result.wallets?.[1].type, "New Bank");
  assert.ok(createAccount([], "President", [{ type: "Cash", balance: 1 }], updated).error);
  assert.ok(addAccountWallet(result.wallets!, "Coordinator", "Maya", 1, updated).error);
});

test("rejects ambiguous wallet names across dynamic positions and types", () => {
  const updated = { positions: ["A", "A B"], walletTypes: ["Cash", "B C", "C"] };
  const first = createAccount([], "A", [{ type: "Cash", balance: 1 }, { type: "B C", balance: 1 }], updated);
  assert.ok(createAccount(first.wallets!, "A B", [{ type: "Cash", balance: 1 }, { type: "C", balance: 1 }], updated).error);
  const second = createAccount(first.wallets!, "A B", [{ type: "Cash", balance: 1 }], updated);
  assert.ok(addAccountWallet(second.wallets!, "A B", "C", 1, updated).error);
});

test("requires a non-zero balance when creating or recreating an account", () => {
  const zeroWallet: Wallet = { id: "2", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 };
  const zero = [{ type: "Cash" as const, balance: 0 }];
  assert.equal(createAccount([], "Auditor", zero).error, ZERO_BALANCE_ERROR);
  assert.equal(createAccount([zeroWallet], "Auditor", zero).error, ZERO_BALANCE_ERROR);
  assert.ok(createAccount([], "Auditor", [{ type: "Cash", balance: 1 }]).wallets);
  assert.ok(createAccount([], "Auditor", [...zero, { type: "GCash", balance: 1 }]).wallets);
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
  const result = createAccount(wallets, "Auditor", [{ type: "Cash", balance: 25 }, { type: "GCash", balance: 50 }]);
  assert.deepEqual(result.wallets, [
    existing[0],
    { ...wallets[1], balance: 25 },
    { ...wallets[2], balance: 50 },
  ]);
  assert.equal(wallets[1].balance, 0);
  assert.ok(createAccount(result.wallets!, "Auditor", [{ type: "Cash", balance: 0 }]).error);
});

test("recreation deactivates unselected wallets and can reactivate them later", () => {
  const wallets: Wallet[] = [
    { id: "1", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0 },
    { id: "2", name: "Auditor GCash", position: "Auditor", type: "GCash", balance: 0 },
  ];
  const result = createAccount(wallets, "Auditor", [{ type: "Cash", balance: 1 }, { type: "BDO", balance: 0 }]);
  assert.equal(result.wallets?.find((wallet) => wallet.id === "2")?.inactive, true);
  const emptied = result.wallets!.map((wallet) => ({ ...wallet, balance: 0 }));
  const recreated = createAccount(emptied, "Auditor", [{ type: "Cash", balance: 0 }, { type: "GCash", balance: 2 }]);
  assert.equal(recreated.wallets?.find((wallet) => wallet.id === "2")?.inactive, undefined);
  assert.equal(recreated.wallets?.find((wallet) => wallet.id === "2")?.balance, 2);
});

test("hides only cards where all wallets are zero", () => {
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
