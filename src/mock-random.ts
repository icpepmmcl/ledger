import type { Ledger, LedgerAction, LedgerSnapshot } from "./ledger-api.ts";
import { EARLIEST_LEDGER_DATE, ledgerToday, monthDates, monthIndex } from "./transaction-calendar.ts";
import { voidEditCount, type Transaction } from "./transaction-history.ts";

/** Draws the picture attached as a receipt. */
export type ReceiptMaker = (title: string, width: number, height: number) => Promise<File>;

/** A plain picture with the title on it, standing in for a photo of a receipt. */
export async function drawReceipt(title: string, width: number, height: number): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#eeeae0";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = context.fillStyle = "#333";
  context.lineWidth = 12;
  context.strokeRect(24, 24, width - 48, height - 48);
  context.font = `${Math.round(width / 16)}px serif`;
  context.fillText("SAMPLE RECEIPT", 64, width / 8);
  context.fillText(title, 64, width / 4, width - 128);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Could not draw a receipt.")), "image/png"));
  return new File([blob], "receipt.png", { type: "image/png" });
}

const DAY = 86_400_000;
const TITLES = ["Snacks for the meeting", "Tarpaulin printing", "Jeepney fare", "Membership dues", "Venue deposit",
  "Raffle tickets", "Sponsor donation", "Extension cord", "Certificates and frames", "Bottled water", "Sticker sales", "Courier fee"];
const CATEGORIES = ["Events", "Supplies", "Travel", "Dues", "Fees", "Merchandise"];

/**
 * Adds a batch of random records to the mock ledger, with at least one of every kind of entry.
 * Everything goes through the ledger's own actions, so it obeys the same rules as typed entries.
 */
export async function addMockTransactions(ledger: Ledger, makeReceipt: ReceiptMaker, random: () => number = Math.random): Promise<LedgerSnapshot> {
  const whole = (from: number, to: number): number => from + Math.floor(random() * (to - from + 1));
  const pick = <T>(list: readonly T[]): T => list[whole(0, list.length - 1)];
  const today = monthDates(monthIndex(ledgerToday()), ledgerToday())[0];
  const first = Date.parse(`${EARLIEST_LEDGER_DATE}T00:00:00Z`);
  const days = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - first) / DAY));
  const anyDate = (): string => new Date(first + whole(0, days) * DAY).toISOString().slice(0, 10);
  const batch = crypto.randomUUID().slice(0, 4).toUpperCase();

  let snapshot = await ledger.load();
  const apply = async (action: LedgerAction, payload: Record<string, unknown>): Promise<void> => {
    snapshot = await ledger.apply(crypto.randomUUID(), action, payload);
  };
  const position = snapshot.wallets[0].position;
  const open = (): typeof snapshot.wallets => snapshot.wallets.filter((wallet) => !wallet.inactive);
  if (open().length < 2) await apply("add_wallet", { position, type: "GCash", balance: whole(100, 900), date: EARLIEST_LEDGER_DATE });
  const [cash, other] = open();

  const add = async (type: Transaction["type"], amount: number, description: string,
    extra: Record<string, unknown> = {}): Promise<string> => {
    const transactionId = crypto.randomUUID();
    await apply("create_transaction", {
      transactionId, type, amount, description, date: anyDate(), category: type === "transfer" ? "" : pick(CATEGORIES),
      walletId: cash.id, toWalletId: type === "transfer" ? other.id : "", ...extra,
    });
    return transactionId;
  };
  const find = (id: string): Transaction => snapshot.transactions.find((transaction) => transaction.id === id)!;
  const flag = (transactionId: string, note: string): Promise<void> => apply("set_flag", { transactionId, note });
  const receipt = async (transactionId: string, width: number, height: number, reason?: string): Promise<void> => {
    const file = await makeReceipt(find(transactionId).description, width, height);
    snapshot = await ledger.setReceipt(crypto.randomUUID(), transactionId, { file, ...(reason ? { reason } : {}) });
  };

  // Money comes in on the first day, so no later expense can overdraw the wallet.
  await add("income", whole(60, 90) * 1000, `Starting fund ${batch}`, { date: EARLIEST_LEDGER_DATE, category: "Dues" });

  for (let entry = 0; entry < 12; entry += 1) {
    await add(random() < 0.4 ? "income" : "expense", whole(20, 900), pick(TITLES));
  }
  await add("expense", 1, "One peso");
  await add("expense", whole(100, 999) + 0.75, "Amount with centavos");
  await add("income", whole(100, 250) * 1000 + 0.5, "Very large amount");
  await add("expense", whole(20, 90), "No category", { category: "" });
  await add("expense", whole(20, 90), "A very long title that keeps going ".repeat(6).slice(0, 200));
  await add("expense", whole(20, 90), `Niña's "special" <snacks> & drinks, ₱ sign`);
  await add("expense", whole(20, 90), "Entered today", { date: today });
  await add("expense", whole(20, 90), "With a long note", { note: "This note explains the entry at length. ".repeat(12).slice(0, 500) });
  await add("transfer", whole(100, 900), "Move between wallets", { note: "Transfer with a note." });

  await flag(await add("expense", whole(50, 400), "Flagged entry"), "No official receipt was given.");
  await flag(await add("expense", whole(50, 400), "Flagged with a long explanation"),
    "The receipt was lost on the way back, so two officers signed a written statement. ".repeat(3).slice(0, 200));

  const amountEdit = await add("expense", 100, "Edited amount");
  await apply("edit_transaction", { transactionId: amountEdit, amount: 100 + whole(1, 80), expectedAmount: 100, reason: "Recounted" });
  const titleEdit = await add("expense", whole(20, 90), "Titel with a typo");
  await apply("edit_transaction", { transactionId: titleEdit, title: "Edited title", expectedTitle: "Titel with a typo", reason: "Spelling" });
  const dateEdit = await add("expense", whole(20, 90), "Edited date", { date: today });
  if (today !== EARLIEST_LEDGER_DATE) {
    await apply("edit_transaction", { transactionId: dateEdit, date: EARLIEST_LEDGER_DATE, expectedDate: today, reason: "Wrong day" });
  }
  const categoryEdit = await add("expense", whole(20, 90), "Edited category", { category: "Fees" });
  await apply("edit_transaction", { transactionId: categoryEdit, category: "Supplies", expectedCategory: "Fees", reason: "Wrong category" });
  const noteEdit = await add("expense", whole(20, 90), "Edited note", { note: "First note" });
  await apply("edit_transaction", { transactionId: noteEdit, note: "Corrected note", expectedNote: "First note", reason: "More detail" });
  const voided = await add("expense", whole(20, 90), "Voided entry");
  await apply("void_transaction", { transactionId: voided, reason: "Recorded twice",
    expectedAmount: find(voided).amount, expectedEditCount: voidEditCount(find(voided)) });

  await receipt(await add("expense", whole(100, 900), "Receipt, tall photo"), 900, 1600);
  await receipt(await add("expense", whole(100, 900), "Receipt, wide photo"), 1600, 900);
  const replaced = await add("expense", whole(100, 900), "Receipt, replaced once");
  await receipt(replaced, 900, 900);
  await receipt(replaced, 1000, 1200, "The first photo was blurry");
  const flaggedReceipt = await add("expense", whole(100, 900), "Receipt and a flag");
  await receipt(flaggedReceipt, 1200, 1500);
  await flag(flaggedReceipt, "The receipt shows a different date.");

  const collection = async (title: string, goals: (number | null)[], extra: Record<string, unknown> = {}) => {
    await apply("create_collection", { title, target: null, ...extra,
      members: goals.map((goal, index) => ({ name: `Person ${index + 1}`, goal })) });
    return snapshot.collections!.at(-1)!;
  };
  const pay = (collectionId: string, amount: number, person: Record<string, unknown>): Promise<void> =>
    apply("create_collected_income", { transactionId: crypto.randomUUID(), type: "income", date: anyDate(), amount,
      description: "Collection payment", category: "Dues", walletId: cash.id, collectionId, ...person });

  const partial = await collection(`Shirts ${batch}`, [300, 300, 300, 300], { acceptsSponsors: true });
  await pay(partial.id, 300, { memberId: partial.members![0].id });
  await pay(partial.id, 150, { memberId: partial.members![1].id });
  await pay(partial.id, 500, {});
  const complete = await collection(`Completed fund ${batch}`, [200, 200]);
  for (const member of complete.members!) await pay(complete.id, 200, { memberId: member.id });
  await apply("create_collected_income", { transactionId: crypto.randomUUID(), type: "expense", date: today, amount: 250,
    description: `Spent from the completed fund ${batch}`, category: "Events", walletId: cash.id, collectionId: complete.id });
  const loose = await collection(`Open donations ${batch}`, [null]);
  await pay(loose.id, whole(20, 400), { memberName: "Walk-in donor" });
  const old = await collection(`Archived collection ${batch}`, [100]);
  await apply("set_collection_archived", { collectionId: old.id, archived: true, reason: "Finished",
    expectedTitle: old.title, expectedTarget: old.target, expectedArchived: false });

  return snapshot;
}
