import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { signInErrorMessage, signInWithUsername } from "../src/username-auth.ts";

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

test("tells a wrong password apart from too many attempts and connection problems", () => {
  assert.equal(signInErrorMessage(400), "Wrong username or password");
  assert.match(signInErrorMessage(429), /Too many attempts/);
  for (const status of [undefined, 0, 500, 503]) assert.match(signInErrorMessage(status), /Check your connection/);
});
