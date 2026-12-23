import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { loadCatalog } from "../src/catalog.ts";

function clientWithCatalog(positions: unknown, wallets: unknown, failedTable?: string) {
  const requests: string[] = [];
  const client = createClient("https://example.supabase.co", "test-public-key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url.pathname + url.search);
        const table = url.pathname.split("/").at(-1);
        const failed = table === failedTable;
        return new Response(JSON.stringify(failed ? { message: "database unavailable" } : table === "officer_positions" ? positions : wallets), {
          status: failed ? 500 : 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  });
  return { client, requests };
}

test("loads active, ordered catalog entries from Supabase", async () => {
  const { client, requests } = clientWithCatalog([{ name: "Coordinator" }], [{ name: "Cash" }, { name: "New Bank" }]);
  assert.deepEqual(await loadCatalog(client), { positions: ["Coordinator"], walletTypes: ["Cash", "New Bank"] });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.match(request, /is_active=eq\.true/);
    assert.match(request, /order=sort_order\.asc%2Cname\.asc/);
  }
});

test("surfaces query errors and rejects invalid catalogs", async () => {
  const failure = clientWithCatalog([], [], "officer_positions");
  await assert.rejects(loadCatalog(failure.client), /Could not load officer positions: database unavailable/);
  const missingCash = clientWithCatalog([], [{ name: "Maya" }]);
  await assert.rejects(loadCatalog(missingCash.client), /Cash wallet type is missing/);
  const duplicate = clientWithCatalog([{ name: "Auditor" }, { name: "auditor" }], [{ name: "Cash" }]);
  await assert.rejects(loadCatalog(duplicate.client), /invalid or duplicate/);
  const delimiter = clientWithCatalog([{ name: "Other|Position" }], [{ name: "Cash" }]);
  await assert.rejects(loadCatalog(delimiter.client), /invalid or duplicate/);
});
