import type { SupabaseClient } from "@supabase/supabase-js";

export type Catalog = {
  positions: readonly string[];
  walletTypes: readonly string[];
};

function names(rows: { name: string }[], label: string): string[] {
  const result = rows.map((row) => row.name);
  if (result.some((name) => typeof name !== "string" || !name.trim() || name !== name.trim() || name.includes("|")) ||
      new Set(result.map((name) => name.toLocaleLowerCase())).size !== result.length) {
    throw new Error(`The ${label} catalog contains invalid or duplicate names.`);
  }
  return result;
}

export async function loadCatalog(client: SupabaseClient): Promise<Catalog> {
  const [positions, wallets] = await Promise.all([
    client.from("officer_positions").select("name").eq("is_active", true).order("sort_order").order("name"),
    client.from("wallet_types").select("name").eq("is_active", true).order("sort_order").order("name"),
  ]);
  if (positions.error) throw new Error(`Could not load officer positions: ${positions.error.message}`);
  if (wallets.error) throw new Error(`Could not load wallet types: ${wallets.error.message}`);
  const positionNames = names(positions.data, "officer position");
  const walletNames = names(wallets.data, "wallet type");
  if (!walletNames.includes("Cash")) throw new Error("The active Cash wallet type is missing.");
  return { positions: positionNames, walletTypes: walletNames };
}
