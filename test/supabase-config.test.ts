import assert from "node:assert/strict";
import test from "node:test";
import { readSupabaseConfig } from "../src/supabase-config.ts";

test("reads and trims Supabase project settings", () => {
  assert.deepEqual(
    readSupabaseConfig(" https://example.supabase.co ", " sb_publishable_test "),
    { url: "https://example.supabase.co", publicKey: "sb_publishable_test" },
  );
});

test("requires both Supabase project settings", () => {
  assert.equal(readSupabaseConfig(undefined, "sb_publishable_test"), null);
  assert.equal(readSupabaseConfig("https://example.supabase.co", "  "), null);
});

test("rejects example placeholder values", () => {
  assert.equal(
    readSupabaseConfig("https://your-project.supabase.co", "sb_publishable_test"),
    null,
  );
  assert.equal(
    readSupabaseConfig("https://example.supabase.co", "your-public-anon-key"),
    null,
  );
});
