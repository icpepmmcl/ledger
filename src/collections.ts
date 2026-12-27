import { escapeHtml } from "./accounts.ts";
import type { Transaction } from "./transaction-history.ts";

export type CollectionEdit = {
  description: string;
  createdAt: string;
  createdByPosition: string;
};

export type CollectionMember = {
  id: string;
  name: string;
  /** Null records what the person pays without asking for a set amount. */
  goal: number | null;
};

export const MAX_COLLECTION_MEMBERS = 500;
export const MAX_MEMBER_NAME_LENGTH = 100;

export type Collection = {
  id: string;
  title: string;
  target: number | null;
  archived?: boolean;
  members?: CollectionMember[];
  acceptsSponsors?: boolean;
  editHistory: CollectionEdit[];
};

export function parseMemberNames(list: string): string[] {
  return list.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
}

/** True when nobody in the collection has a set amount, so payers can be added as they pay. */
export function isOpenCollection(collection: Collection): boolean {
  return (collection.members ?? []).every((member) => member.goal === null);
}

export function findMember(members: readonly CollectionMember[], name: string): CollectionMember | undefined {
  const wanted = name.trim().toLocaleLowerCase();
  return members.find((member) => member.name.toLocaleLowerCase() === wanted);
}

export function membersError(members: readonly { name: string; goal: number | null }[], openAllowed = false): string | null {
  if (members.length > MAX_COLLECTION_MEMBERS) return `A collection can have at most ${MAX_COLLECTION_MEMBERS} people.`;
  const names = new Set<string>();
  for (const { name, goal } of members) {
    const trimmed = name.trim();
    if (!trimmed) return "Enter a name for every person.";
    if (trimmed.length > MAX_MEMBER_NAME_LENGTH) return `Names can have at most ${MAX_MEMBER_NAME_LENGTH} characters.`;
    if (names.has(trimmed.toLocaleLowerCase())) return `${trimmed} is listed more than once.`;
    names.add(trimmed.toLocaleLowerCase());
    if (goal === null && openAllowed) continue;
    if (goal === null) return `Enter an amount above zero, with at most two decimal places, for ${trimmed}.`;
    const cents = Math.round(goal * 100);
    if (!Number.isFinite(goal) || goal <= 0 || !Number.isSafeInteger(cents) || Math.abs(goal * 100 - cents) > 0.000001) {
      return `Enter an amount above zero, with at most two decimal places, for ${trimmed}.`;
    }
  }
  if (members.some((member) => member.goal === null) && members.some((member) => member.goal !== null)) {
    return "Give everyone an amount, or leave all amounts empty.";
  }
  return null;
}

export function membersGoal(members: readonly { goal: number | null }[]): number {
  return members.reduce((sum, member) => sum + Math.round((member.goal ?? 0) * 100), 0) / 100;
}

/** An empty member ID means a sponsor, which only some collections with people accept. */
export function memberAssignmentError(collection: Collection, memberId: string): string | null {
  const members = collection.members ?? [];
  if (!memberId) return !isOpenCollection(collection) && !collection.acceptsSponsors ? "Select a person for this collection." : null;
  return members.some((member) => member.id === memberId) ? null : "Select a person in this collection.";
}

/** What a person paid, less what was returned to them. Without a member ID, the income not assigned to anyone. */
export function memberTotal(collection: Collection, transactions: readonly Transaction[], memberId?: string): number {
  const own = transactions.filter((transaction) => transaction.collectionMemberId === memberId);
  const returned = memberId === undefined ? 0 : collectionSpent(collection, own);
  return (Math.round(collectionTotal(collection, own) * 100) - Math.round(returned * 100)) / 100;
}

/** Linked expenses that name a person: money given back to someone who paid too much. */
export function collectionReturned(collection: Collection, transactions: readonly Transaction[]): number {
  return collectionSpent(collection, transactions.filter((transaction) => transaction.collectionMemberId !== undefined));
}

/** What counts towards the goal: the money collected, less what was returned. */
export function collectionTowardGoal(collection: Collection, transactions: readonly Transaction[]): number {
  return (Math.round(collectionTotal(collection, transactions) * 100) - Math.round(collectionReturned(collection, transactions) * 100)) / 100;
}

const CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

const peopleCount = (count: number): string => `${count} ${count === 1 ? "person" : "people"}`;

// No set amounts: show who paid what, folding equal amounts into one row. A named person counts once
// with everything they paid; each payment without a name counts as one person.
function renderPayers(collection: Collection, transactions: readonly Transaction[]): string {
  const named = (collection.members ?? [])
    .map((member) => ({ name: member.name, cents: Math.round(memberTotal(collection, transactions, member.id) * 100) }))
    .filter((row) => row.cents !== 0);
  const returned = named.filter((row) => row.cents < 0);
  const unnamed = transactions.filter((transaction) => transaction.collectionId === collection.id &&
    transaction.type === "income" && !transaction.void && !transaction.collectionMemberId);
  const sponsored = collection.acceptsSponsors ? memberTotal(collection, transactions) : 0;
  const rows: { name: string; cents: number }[] = [...named.filter((row) => row.cents > 0),
    ...(collection.acceptsSponsors ? [] : unnamed.map((transaction) => ({ name: "", cents: Math.round(transaction.amount * 100) })))];
  if (!rows.length && !sponsored && !returned.length) return "";
  const groups = new Map<number, string[]>();
  for (const row of rows) groups.set(row.cents, [...groups.get(row.cents) ?? [], row.name]);
  const figure = (cents: number): string => `<span class="money-figure">${cents < 0 ? "−" : ""}₱${(Math.abs(cents) / 100).toLocaleString()}</span>`;
  const person = (label: string, cents: number): string => `<li class="collection-card__person">
            <span class="collection-card__person-name">${label}</span>
            <span class="collection-card__person-amount collection-card__person-amount--paid">${figure(cents)}</span>
          </li>`;
  const group = (cents: number, names: string[]): string => {
    const listed = names.filter(Boolean);
    const missing = names.length - listed.length;
    const label = `${peopleCount(names.length)} × ₱${(cents / 100).toLocaleString()}`;
    if (!listed.length) return person(label, cents * names.length);
    if (names.length === 1) return person(escapeHtml(listed[0]), cents);
    return `<li class="collection-card__group">
            <details class="collection-card__payers">
              <summary><span>${label}</span>${CHEVRON}<span class="collection-card__person-amount collection-card__person-amount--paid">${figure(cents * names.length)}</span></summary>
              <ul>${listed.map((name) => `<li>${escapeHtml(name)}</li>`).join("")}${missing ? `<li>${missing} without a name</li>` : ""}</ul>
            </details>
          </li>`;
  };
  return `
      <details class="collection-card__details">
        <summary><span>People</span><span class="collection-card__count">${rows.length} paid</span>
          ${CHEVRON}
        </summary>
        <ul class="collection-card__entries collection-card__people">
          ${[...groups].sort(([a], [b]) => b - a).map(([cents, names]) => group(cents, names)).join("")}
          ${returned.map((row) => person(`Returned to ${escapeHtml(row.name)}`, row.cents)).join("")}
          ${sponsored > 0 ? `<li class="collection-card__person collection-card__person--other">
            <span class="collection-card__person-name">Sponsors</span>
            <span class="collection-card__person-amount">₱${sponsored.toLocaleString()}</span>
          </li>` : ""}
        </ul>
      </details>`;
}

function renderMembers(collection: Collection, transactions: readonly Transaction[]): string {
  const members = (collection.members ?? []).flatMap((member) => member.goal === null ? [] : [{ ...member, goal: member.goal }]);
  if (isOpenCollection(collection)) return renderPayers(collection, transactions);
  const rows = members.map((member) => ({ ...member, paid: memberTotal(collection, transactions, member.id) }));
  const paidCount = rows.filter((row) => Math.round(row.paid * 100) >= Math.round(row.goal * 100)).length;
  const other = memberTotal(collection, transactions);
  return `
      <details class="collection-card__details">
        <summary><span>People</span><span class="collection-card__count">${paidCount} of ${members.length} paid</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </summary>
        <ul class="collection-card__entries collection-card__people">
          ${rows.map((row) => `<li class="collection-card__person">
            <span class="collection-card__person-name">${escapeHtml(row.name)}</span>
            <span class="collection-card__person-amount${Math.round(row.paid * 100) >= Math.round(row.goal * 100) ? " collection-card__person-amount--paid" : ""}"><span class="money-figure">₱${row.paid.toLocaleString()}</span><span class="money-of">of</span><span class="money-figure">₱${row.goal.toLocaleString()}</span></span>
            <div class="collection-card__progress" role="progressbar" aria-label="${escapeHtml(row.name)} progress" aria-valuemin="0" aria-valuemax="${row.goal}" aria-valuenow="${Math.min(row.paid, row.goal)}"><span style="width: ${Math.min(100, row.paid / row.goal * 100)}%"></span></div>
          </li>`).join("")}
          ${collection.acceptsSponsors || other > 0 ? `<li class="collection-card__person collection-card__person--other">
            <span class="collection-card__person-name">${collection.acceptsSponsors ? "Sponsors" : "Unassigned"}</span>
            <span class="collection-card__person-amount">₱${other.toLocaleString()}</span>
          </li>` : ""}
        </ul>
      </details>`;
}

function linkedTotal(collection: Collection, transactions: readonly Transaction[], type: Transaction["type"]): number {
  return transactions.reduce((sum, transaction) =>
    sum + (transaction.collectionId === collection.id && transaction.type === type && !transaction.void ? Math.round(transaction.amount * 100) : 0), 0) / 100;
}

/** Money collected. Linked expenses never count towards it, or towards the goal. */
export function collectionTotal(collection: Collection, transactions: readonly Transaction[]): number {
  return linkedTotal(collection, transactions, "income");
}

export function collectionSpent(collection: Collection, transactions: readonly Transaction[]): number {
  return linkedTotal(collection, transactions, "expense");
}

export function collectionProjection(collections: readonly Collection[], transactions: readonly Transaction[], balance: number): number {
  return (Math.round(balance * 100) + collections.reduce((sum, collection) =>
    sum + (collection.archived || collection.target === null ? 0 : Math.max(0, Math.round(collection.target * 100) - Math.round(collectionTowardGoal(collection, transactions) * 100))), 0)) / 100;
}

export function renderFigures(total: number, spent: number): string {
  const net = (Math.round(total * 100) - Math.round(spent * 100)) / 100;
  return `<div class="collection-card__totals">
        <span>Collected <strong>₱${total.toLocaleString()}</strong></span>
        <span>Spent <strong>₱${spent.toLocaleString()}</strong></span>
        <span>Net <strong>${net < 0 ? "−" : ""}₱${Math.abs(net).toLocaleString()}</strong></span>
      </div>`;
}

export function renderCollection(collection: Collection, transactions: readonly Transaction[], canWrite: boolean, index: number, lifecycleEnabled = false): string {
  const entries = transactions.filter((transaction) => transaction.collectionId === collection.id);
  const total = collectionTotal(collection, transactions);
  const counted = collectionTowardGoal(collection, transactions);
  const remaining = collection.target === null ? null : Math.max(0, Math.round(collection.target * 100) - Math.round(counted * 100)) / 100;
  const progress = collection.target === null ? null : Math.min(100, counted / collection.target * 100);
  const overage = collection.target === null ? 0 : Math.max(0, Math.round(counted * 100) - Math.round(collection.target * 100)) / 100;
  const spent = collectionSpent(collection, transactions);
  const payer = (transaction: Transaction): string => {
    if (transaction.type === "expense") {
      const person = collection.members?.find((entry) => entry.id === transaction.collectionMemberId);
      return person ? `Returned to ${person.name} · ` : "Expense · ";
    }
    if (!collection.members?.length) return "";
    const member = collection.members.find((entry) => entry.id === transaction.collectionMemberId);
    return `${member ? member.name : collection.acceptsSponsors ? "Sponsor" : isOpenCollection(collection) ? "No name" : "Unassigned"} · `;
  };
  return `
    <article class="collection-card${collection.archived ? " collection-card--archived" : ""}">
      <div class="collection-card__status">
        <span>${collection.archived ? (remaining === 0 ? "Complete" : "Archived") : (remaining === 0 ? "Goal reached" : "Ongoing")}</span>
        ${canWrite ? `<button class="account-card__menu-toggle collection-card__menu-toggle" type="button" aria-label="Actions for ${escapeHtml(collection.title)}" aria-haspopup="menu" aria-expanded="false" aria-controls="collection-menu-${index}">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
        </button>` : ""}
      </div>
      ${canWrite ? `
        <div class="account-card__menu" id="collection-menu-${index}" role="menu" hidden>
          <button type="button" class="account-card__manage" role="menuitem" data-collection-edit="${escapeHtml(collection.id)}">Edit collection</button>
          ${lifecycleEnabled ? `<button type="button" class="account-card__manage" role="menuitem" data-collection-lifecycle="${collection.archived ? "restore" : "archive"}" data-collection-id="${escapeHtml(collection.id)}">${collection.archived ? "Restore collection" : "Archive collection"}</button>
          <button type="button" class="account-card__manage" role="menuitem" data-collection-lifecycle="delete" data-collection-id="${escapeHtml(collection.id)}"${entries.length ? ' disabled title="Unlink all transactions before deleting."' : ""}>Delete collection</button>` : ""}
        </div>` : ""}
      <div class="collection-card__header">
        <h3>${escapeHtml(collection.title)}</h3>
      </div>
      ${renderFigures(total, spent)}
      <div class="collection-card__target">${collection.target !== null && remaining !== null && progress !== null ? `<div class="collection-card__progress" role="progressbar" aria-label="Collection progress"
        aria-valuemin="0" aria-valuemax="${collection.target}" aria-valuenow="${Math.min(counted, collection.target)}">
        <span style="width: ${progress}%"></span>
      </div>
      <p class="collection-card__remaining">${overage > 0 ? `₱${overage.toLocaleString()} above goal` : `₱${remaining.toLocaleString()} needed`} · Goal ₱${collection.target.toLocaleString()}</p>` : ""}</div>
      <div class="collection-card__lists">${renderMembers(collection, transactions)}
      <details class="collection-card__details">
        <summary><span>Transactions</span><span class="collection-card__count">${entries.length}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </summary>
        <ul class="collection-card__entries">
          ${entries.map((transaction) => `<li><span><strong>${escapeHtml(transaction.description)}${transaction.void ? " (voided)" : ""}</strong><small>${escapeHtml(payer(transaction))}<span class="collection-card__date">${escapeHtml(transaction.date)}</span></small></span><strong${transaction.type === "expense" && !transaction.void ? ' class="collection-card__expense"' : ""}>${transaction.void ? "Voided" : `${transaction.type === "expense" ? "−" : "+"} ₱${transaction.amount.toLocaleString()}`}</strong></li>`).join("") || "<li>No transactions yet.</li>"}
        </ul>
      </details>
      <details class="collection-card__details">
        <summary><span>Edit history</span><span class="collection-card__count">${collection.editHistory.length}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </summary>
        <ul class="collection-card__entries collection-card__entries--history">
          ${collection.editHistory.map((edit) => `<li><span><strong>${escapeHtml(edit.description)}</strong><small>${escapeHtml(edit.createdByPosition)} · ${escapeHtml(new Date(edit.createdAt).toLocaleString())}</small></span></li>`).join("") || "<li>No edits yet.</li>"}
        </ul>
      </details></div>
    </article>`;
}
