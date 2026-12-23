import type { Catalog } from "./catalog.ts";

export type Wallet = {
  id: string;
  name: string;
  position: string;
  type: string;
  balance: number;
  inactive?: boolean;
};

export const ZERO_BALANCE_ERROR = "Enter an initial amount greater than zero for at least one wallet.";

function validBalance(balance: number): boolean {
  const cents = Math.round(balance * 100);
  return Number.isFinite(balance) && balance >= 0 && Number.isSafeInteger(cents) &&
    Math.abs(balance * 100 - cents) <= 0.000001;
}

export function availableAccountPositions(wallets: readonly Wallet[], catalog: Catalog): string[] {
  const funded = new Set(wallets.filter((wallet) => wallet.balance !== 0)
    .map((wallet) => wallet.position.toLocaleLowerCase()));
  return catalog.positions.filter((position) => !funded.has(position.toLocaleLowerCase()));
}

export function visibleAccountPositions(wallets: readonly Wallet[]): string[] {
  const funded = new Set(wallets.filter((wallet) => wallet.balance !== 0).map((wallet) => wallet.position));
  return [...new Set(wallets.map((wallet) => wallet.position))].filter((position) => funded.has(position));
}

export function createAccount(
  existing: Wallet[],
  position: string,
  amounts: readonly { type: string; balance: number }[],
  catalog: Catalog,
): { wallets: Wallet[]; error?: never } | { error: string; wallets?: never } {
  const name = position.trim();
  if (!catalog.positions.includes(name)) return { error: "Select a valid position." };
  const matchesPosition = (wallet: Wallet): boolean => wallet.position.toLocaleLowerCase() === name.toLocaleLowerCase();
  if (existing.some((wallet) => matchesPosition(wallet) && wallet.balance !== 0)) {
    return { error: "An account with a non-zero balance already exists for this position." };
  }
  if (!amounts.some((amount) => amount.type === "Cash") ||
      amounts.some((amount) => !catalog.walletTypes.includes(amount.type)) ||
      new Set(amounts.map((amount) => amount.type)).size !== amounts.length) {
    return { error: "Select valid, distinct wallets including Cash." };
  }
  if (!amounts.every(({ balance }) => validBalance(balance))) {
    return { error: "Enter a valid non-negative amount with at most two decimal places for each wallet." };
  }
  if (amounts.some(({ type }) => existing.some((wallet) =>
    wallet.name.toLocaleLowerCase() === `${name} ${type}`.toLocaleLowerCase() &&
    !(matchesPosition(wallet) && wallet.type === type)))) {
    return { error: "A wallet name conflicts with another account wallet." };
  }
  if (amounts.every(({ balance }) => balance === 0)) {
    return { error: ZERO_BALANCE_ERROR };
  }

  const wallets = existing.map((wallet) => {
    if (!matchesPosition(wallet)) return wallet;
    const amount = amounts.find((entry) => entry.type === wallet.type);
    if (!amount) return { ...wallet, balance: 0, inactive: true };
    const { inactive: _inactive, ...activeWallet } = wallet;
    return { ...activeWallet, balance: amount.balance };
  });
  for (const { type, balance } of amounts) {
    if (!existing.some((wallet) => matchesPosition(wallet) && wallet.type === type)) {
      wallets.push({
        id: crypto.randomUUID(),
        name: `${name} ${type}`,
        position: name,
        type,
        balance,
      });
    }
  }
  return { wallets };
}

export function addAccountWallet(
  existing: readonly Wallet[],
  position: string,
  type: string,
  balance: number,
  catalog: Catalog,
): { wallets: Wallet[]; wallet: Wallet; error?: never } | { error: string; wallets?: never; wallet?: never } {
  if (!visibleAccountPositions(existing).includes(position)) return { error: "Select an existing account." };
  if (!catalog.walletTypes.includes(type)) return { error: "Select a valid wallet." };
  const previous = existing.find((wallet) => wallet.position === position && wallet.type === type);
  if (previous && (!previous.inactive || previous.balance !== 0)) return { error: "This account already has that wallet." };
  if (existing.some((wallet) => wallet !== previous &&
    wallet.name.toLocaleLowerCase() === `${position} ${type}`.toLocaleLowerCase())) {
    return { error: "A wallet name conflicts with another account wallet." };
  }
  if (!validBalance(balance)) {
    return { error: "Enter a non-negative amount with at most two decimal places." };
  }
  const wallet: Wallet = previous
    ? { id: previous.id, name: previous.name, position, type, balance }
    : { id: crypto.randomUUID(), name: `${position} ${type}`, position, type, balance };
  return {
    wallet,
    wallets: previous ? existing.map((entry) => entry === previous ? wallet : entry) : [...existing, wallet],
  };
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}
