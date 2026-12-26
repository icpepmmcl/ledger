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
  goal: number;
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

export function membersError(members: readonly { name: string; goal: number }[]): string | null {
  if (members.length > MAX_COLLECTION_MEMBERS) return `A collection can have at most ${MAX_COLLECTION_MEMBERS} people.`;
  const names = new Set<string>();
  for (const { name, goal } of members) {
    const trimmed = name.trim();
    if (!trimmed) return "Enter a name for every person.";
    if (trimmed.length > MAX_MEMBER_NAME_LENGTH) return `Names can have at most ${MAX_MEMBER_NAME_LENGTH} characters.`;
    if (names.has(trimmed.toLocaleLowerCase())) return `${trimmed} is listed more than once.`;
    names.add(trimmed.toLocaleLowerCase());
    const cents = Math.round(goal * 100);
    if (!Number.isFinite(goal) || goal <= 0 || !Number.isSafeInteger(cents) || Math.abs(goal * 100 - cents) > 0.000001) {
      return `Enter an amount above zero, with at most two decimal places, for ${trimmed}.`;
    }
  }
  return null;
}

export function membersGoal(members: readonly { goal: number }[]): number {
  return members.reduce((sum, member) => sum + Math.round(member.goal * 100), 0) / 100;
}

/** An empty member ID means a sponsor, which only some collections with people accept. */
export function memberAssignmentError(collection: Collection, memberId: string): string | null {
  const members = collection.members ?? [];
  if (!memberId) return members.length && !collection.acceptsSponsors ? "Select a person for this collection." : null;
  return members.some((member) => member.id === memberId) ? null : "Select a person in this collection.";
}

/** Without a member ID, totals the income that is not assigned to anyone. */
export function memberTotal(collection: Collection, transactions: readonly Transaction[], memberId?: string): number {
  return collectionTotal(collection, transactions.filter((transaction) => transaction.collectionMemberId === memberId));
}

function renderMembers(collection: Collection, transactions: readonly Transaction[]): string {
  const members = collection.members ?? [];
  if (!members.length) return "";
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

export function collectionTotal(collection: Collection, transactions: readonly Transaction[]): number {
  return transactions.reduce((sum, transaction) =>
    sum + (transaction.collectionId === collection.id && !transaction.void ? Math.round(transaction.amount * 100) : 0), 0) / 100;
}

export function collectionProjection(collections: readonly Collection[], transactions: readonly Transaction[], balance: number): number {
  return (Math.round(balance * 100) + collections.reduce((sum, collection) =>
    sum + (collection.archived || collection.target === null ? 0 : Math.max(0, Math.round(collection.target * 100) - Math.round(collectionTotal(collection, transactions) * 100))), 0)) / 100;
}

export function renderCollection(collection: Collection, transactions: readonly Transaction[], canWrite: boolean, index: number, lifecycleEnabled = false): string {
  const entries = transactions.filter((transaction) => transaction.collectionId === collection.id);
  const total = collectionTotal(collection, transactions);
  const remaining = collection.target === null ? null : Math.max(0, Math.round(collection.target * 100) - Math.round(total * 100)) / 100;
  const progress = collection.target === null ? null : Math.min(100, total / collection.target * 100);
  const overage = collection.target === null ? 0 : Math.max(0, Math.round(total * 100) - Math.round(collection.target * 100)) / 100;
  const payer = (transaction: Transaction): string => {
    if (!collection.members?.length) return "";
    const member = collection.members.find((entry) => entry.id === transaction.collectionMemberId);
    return `${member ? member.name : collection.acceptsSponsors ? "Sponsor" : "Unassigned"} · `;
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
      <div class="collection-card__totals${collection.target === null ? " collection-card__totals--no-goal" : ""}">
        <span>Collected <strong>₱${total.toLocaleString()}</strong></span>
        <span>Goal <strong>${collection.target === null ? "No goal" : `₱${collection.target.toLocaleString()}`}</strong></span>
      </div>
      ${collection.target !== null && remaining !== null && progress !== null ? `<div class="collection-card__progress" role="progressbar" aria-label="Collection progress"
        aria-valuemin="0" aria-valuemax="${collection.target}" aria-valuenow="${Math.min(total, collection.target)}">
        <span style="width: ${progress}%"></span>
      </div>
      <p class="collection-card__remaining">${overage > 0 ? `₱${overage.toLocaleString()} above goal` : `₱${remaining.toLocaleString()} needed`}</p>` : ""}
      ${renderMembers(collection, transactions)}
      <details class="collection-card__details">
        <summary><span>Transactions</span><span class="collection-card__count">${entries.length}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </summary>
        <ul class="collection-card__entries">
          ${entries.map((transaction) => `<li><span><strong>${escapeHtml(transaction.description)}${transaction.void ? " (voided)" : ""}</strong><small>${escapeHtml(payer(transaction) + transaction.date)}</small></span><strong>${transaction.void ? "Voided" : `+ ₱${transaction.amount.toLocaleString()}`}</strong></li>`).join("") || "<li>No transactions yet.</li>"}
        </ul>
      </details>
      <details class="collection-card__details">
        <summary><span>Edit history</span><span class="collection-card__count">${collection.editHistory.length}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </summary>
        <ul class="collection-card__entries collection-card__entries--history">
          ${collection.editHistory.map((edit) => `<li><span><strong>${escapeHtml(edit.description)}</strong><small>${escapeHtml(edit.createdByPosition)} · ${escapeHtml(new Date(edit.createdAt).toLocaleString())}</small></span></li>`).join("") || "<li>No edits yet.</li>"}
        </ul>
      </details>
    </article>`;
}
