import assert from "node:assert/strict";
import test from "node:test";
import { LedgerSync } from "../src/ledger-sync.ts";

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("defers updates while a form is open and resumes when it closes", async () => {
  let blocked = true;
  let loads = 0;
  const applied: number[] = [];
  const sync = new LedgerSync(
    async () => ++loads,
    () => blocked,
    (value) => applied.push(value),
    (error) => { throw error; },
    () => {},
  );
  sync.request();
  sync.request();
  assert.equal(loads, 0);
  blocked = false;
  sync.resume();
  await tick();
  assert.deepEqual(applied, [1]);
  sync.stop();
});

test("discards an in-flight snapshot when a newer change arrives", async () => {
  const resolvers: ((value: number) => void)[] = [];
  const applied: number[] = [];
  const sync = new LedgerSync(
    () => new Promise<number>((resolve) => resolvers.push(resolve)),
    () => false,
    (value) => applied.push(value),
    (error) => { throw error; },
    () => {},
  );
  sync.request();
  sync.request();
  resolvers[0](1);
  await tick();
  assert.deepEqual(applied, []);
  assert.equal(resolvers.length, 2);
  resolvers[1](2);
  await tick();
  assert.deepEqual(applied, [2]);
  sync.stop();
});

test("reports a failed refresh, retries, and ignores results after stopping", async () => {
  let attempts = 0;
  let resolveLast: ((value: number) => void) | undefined;
  const applied: number[] = [];
  const errors: unknown[] = [];
  let successes = 0;
  const sync = new LedgerSync(
    () => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error("offline"));
      if (attempts === 2) return Promise.resolve(2);
      return new Promise<number>((resolve) => { resolveLast = resolve; });
    },
    () => false,
    (value) => applied.push(value),
    (error) => errors.push(error),
    () => { successes += 1; },
  );
  sync.request();
  await tick();
  assert.equal(errors.length, 1);
  sync.request();
  await tick();
  assert.deepEqual(applied, [2]);
  assert.equal(successes, 1);
  sync.request();
  sync.stop();
  resolveLast?.(3);
  await tick();
  assert.deepEqual(applied, [2]);
});
