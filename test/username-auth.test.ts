import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { signInWithUsername } from "../src/username-auth.ts";

test("normalizes the username and appends the synthetic email suffix", async () => {
  let credentials: unknown;
  const response = { data: { user: null, session: null }, error: null };
  const auth: Pick<SupabaseClient["auth"], "signInWithPassword"> = {
    async signInWithPassword(input) {
      credentials = input;
      return response;
    },
  };

  assert.equal(await signInWithUsername(auth, "  USER@ICPEPMMCL  ", " Password "), response);
  assert.deepEqual(credentials, { email: "user@icpepmmcl.invalid", password: " Password " });
});
