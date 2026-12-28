import type { Wallet } from "./accounts.ts";
import type { Collection, CollectionMember } from "./collections.ts";
import type { LedgerSnapshot } from "./ledger-api.ts";
import type { Transaction } from "./transaction-history.ts";
import { walletChanges } from "./wallet-history.ts";

// Made-up records for trying out the dashboard and the printed report in development. No real people.
export function withDemoRecords(base: LedgerSnapshot): LedgerSnapshot {
  const wallets: Wallet[] = [
    { id: "mock-cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 0 },
    { id: "mock-gcash", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 0 },
    { id: "mock-secretary", name: "Secretary Cash", position: "Secretary", type: "Cash", balance: 0 },
  ];
  const people = (prefix: string, count: number, goal: number): CollectionMember[] => Array.from({ length: count },
    (_, index) => ({ id: `${prefix}-${index + 1}`, name: `Student ${String(index + 1).padStart(2, "0")}`, goal }));
  const collection = (id: string, title: string, target: number, members: CollectionMember[] = []): Collection =>
    ({ id, title, target, archived: false, members, acceptsSponsors: false, editHistory: [] });
  const collections = [
    collection("demo-uniform", "Uniform", 9000, people("uniform", 20, 450)),
    collection("demo-assembly", "ICpEP R4A General Assembly", 5100, people("assembly", 12, 425)),
    collection("demo-jersey", "MITL Jersey", 37400),
  ];

  const transactions: Transaction[] = [];
  const add = (date: string, type: Transaction["type"], amount: number, description: string, extra: Partial<Transaction> = {}): void => {
    const [hour, minute] = [9 + (transactions.length % 9), (transactions.length * 7) % 60];
    const wallet = wallets[0];
    transactions.push({
      id: `demo-${transactions.length + 1}`, date, type, amount, initialAmount: amount, description, editHistory: [],
      createdBy: "mock-officer", createdByPosition: "Mock officer",
      createdAt: `${date}T${String(hour - 8).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`,
      ...(type === "transfer" ? {} : { wallet: wallet.name, walletId: wallet.id }),
      ...extra,
    });
  };
  const move = (date: string, amount: number, to: Wallet, description: string): void => add(date, "transfer", amount, description,
    { fromWalletId: wallets[0].id, fromWallet: wallets[0].name, toWalletId: to.id, toWallet: to.name });

  add("2026-08-01", "income", 1045, "Initial balance", { category: "Initial balance" });
  for (let person = 1; person <= 18; person += 1) {
    add(person <= 9 ? "2026-09-07" : "2026-09-21", "income", 450, "Uniform payment",
      { category: "Uniform", collectionId: "demo-uniform", collectionMemberId: `uniform-${person}` });
  }
  add("2026-10-05", "income", 60, "Uniform partial payment",
    { category: "Uniform", collectionId: "demo-uniform", collectionMemberId: "uniform-19" });

  add("2026-10-20", "expense", 240, "Talent fee for ID lace", { category: "Fees", flag: "No official receipt; the artist signed an acknowledgement instead." });
  add("2026-10-27", "expense", 1000, "Birthday cake", { category: "Events" });
  add("2026-11-03", "expense", 36, "Printing expenses for renewal", { category: "Supplies" });
  add("2026-11-06", "income", 200, "ICpEP-MMCL registration", { category: "Dues" });
  [425, 425, 425, 425, 425, 400].forEach((paid, index) => add("2026-11-12", "income", paid, "General assembly fee",
    { category: "Events", collectionId: "demo-assembly", collectionMemberId: `assembly-${index + 1}` }));
  add("2026-11-16", "expense", 5100, "Registration for the general assembly",
    { category: "Events", collectionId: "demo-assembly", note: "Paid in full ahead of the remaining payments." });
  add("2026-11-21", "expense", 1000, "Gas and toll expenses for GA", { category: "Travel" });
  add("2026-11-24", "expense", 20, "Cashout fees", { category: "Fees", flag: "Charged by the cash-out counter." });
  [12000, 12000, 13400].forEach((paid) => add("2026-11-27", "income", paid, "Jersey orders",
    { category: "Merchandise", collectionId: "demo-jersey" }));
  add("2026-11-30", "expense", 37400, "Jersey supplier payment", { category: "Merchandise", collectionId: "demo-jersey" });
  move("2026-12-01", 1600, wallets[1], "Move to GCash");
  move("2026-12-03", 314, wallets[2], "Cash for the secretary");

  const cents = new Map<string, number>();
  for (const change of transactions.flatMap(walletChanges)) cents.set(change.walletId, (cents.get(change.walletId) ?? 0) + change.cents);
  return {
    ...base,
    wallets: wallets.map((wallet) => ({ ...wallet, balance: (cents.get(wallet.id) ?? 0) / 100 })),
    collections,
    transactions,
  };
}
