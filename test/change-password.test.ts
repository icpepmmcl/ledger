import assert from "node:assert/strict";
import test from "node:test";
import { changePassword } from "../src/change-password.ts";

type Auth = Parameters<typeof changePassword>[0];
function fakeAuth(errors: { signIn?: object; update?: object; signOut?: object } = {}): { auth: Auth; calls: unknown[] } {
  const calls: unknown[] = [];
  const reply = (name: string, error?: object) => async (input: unknown) => {
    calls.push([name, input]);
    return { data: {}, error: error ?? null };
  };
  return { calls, auth: { signInWithPassword: reply("signIn", errors.signIn), updateUser: reply("update", errors.update),
    signOut: reply("signOut", errors.signOut) } as unknown as Auth };
}

test("proves the current password, changes it, then signs out other devices", async () => {
  const { auth, calls } = fakeAuth();
  assert.deepEqual(await changePassword(auth, "a@b.invalid", "old", "new-one"), { othersSignedOut: true });
  assert.deepEqual(calls, [["signIn", { email: "a@b.invalid", password: "old" }],
    ["update", { password: "new-one", current_password: "old" }], ["signOut", { scope: "others" }]]);
});

test("a wrong current password changes nothing", async () => {
  const { auth, calls } = fakeAuth({ signIn: { code: "invalid_credentials" } });
  assert.deepEqual(await changePassword(auth, "a", "bad", "new"), { error: "The current password is wrong." });
  assert.equal(calls.length, 1);
});

test("reports a rejected password, and a change that left other devices signed in", async () => {
  assert.match((await changePassword(fakeAuth({ update: { code: "weak_password" } }).auth, "a", "b", "c")).error!, /too easy/);
  assert.deepEqual(await changePassword(fakeAuth({ signOut: { message: "down" } }).auth, "a", "b", "c"), { othersSignedOut: false });
});
