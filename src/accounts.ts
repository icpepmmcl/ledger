export type Wallet = {
  id: string;
  name: string;
  position: string;
  type: "Cash" | "GCash";
  balance: number;
};

export const ACCOUNT_POSITIONS: readonly string[] = [
  "President",
  "Secretary",
  "Treasurer",
  "Treasurer Secretariat",
  "Auditor",
];

export const ZERO_BALANCE_ERROR = "Enter an initial amount greater than zero for Cash or GCash.";

export function availableAccountPositions(wallets: readonly Wallet[]): string[] {
  const funded = new Set(wallets.filter((wallet) => wallet.balance !== 0)
    .map((wallet) => wallet.position.toLocaleLowerCase()));
  return ACCOUNT_POSITIONS.filter((position) => !funded.has(position.toLocaleLowerCase()));
}

export function visibleAccountPositions(wallets: readonly Wallet[]): string[] {
  const funded = new Set(wallets.filter((wallet) => wallet.balance !== 0).map((wallet) => wallet.position));
  return [...new Set(wallets.map((wallet) => wallet.position))].filter((position) => funded.has(position));
}

export function createAccount(
  existing: Wallet[],
  position: string,
  cash: number,
  gcash: number,
): { wallets: Wallet[]; error?: never } | { error: string; wallets?: never } {
  const name = position.trim();
  if (!ACCOUNT_POSITIONS.includes(name)) return { error: "Select a valid position." };
  const matchesPosition = (wallet: Wallet): boolean => wallet.position.toLocaleLowerCase() === name.toLocaleLowerCase();
  if (existing.some((wallet) => matchesPosition(wallet) && wallet.balance !== 0)) {
    return { error: "An account with a non-zero balance already exists for this position." };
  }
  if (![cash, gcash].every((amount) => Number.isFinite(amount) && amount >= 0)) {
    return { error: "Enter a valid non-negative amount for both wallets." };
  }
  if (cash === 0 && gcash === 0) {
    return { error: ZERO_BALANCE_ERROR };
  }

  const wallets = existing.map((wallet) => matchesPosition(wallet)
    ? { ...wallet, balance: wallet.type === "Cash" ? cash : gcash }
    : wallet);
  for (const type of ["Cash", "GCash"] as const) {
    if (!existing.some((wallet) => matchesPosition(wallet) && wallet.type === type)) {
      wallets.push({
        id: crypto.randomUUID(),
        name: `${name} ${type}`,
        position: name,
        type,
        balance: type === "Cash" ? cash : gcash,
      });
    }
  }
  return { wallets };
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
