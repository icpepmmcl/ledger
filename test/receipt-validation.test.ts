import assert from "node:assert/strict";
import test from "node:test";
import { receiptFilename } from "../src/receipt-validation.ts";

const id = "3f2a9c1e-0000-4000-8000-000000000001";

test("names receipts after the transaction title, with the version and transaction ID", () => {
  assert.equal(receiptFilename(id, "image/jpeg", "Membership dues", 1), `Membership dues v1 - ${id}.jpg`);
  assert.equal(receiptFilename(id, "image/png", "Membership dues", 2), `Membership dues v2 - ${id}.png`);
  assert.equal(receiptFilename(id, "image/webp", "Membership dues"), `Membership dues v1 - ${id}.webp`);
});

test("cleans unsafe characters and falls back to the ID alone without a title", () => {
  assert.equal(receiptFilename(id, "image/jpeg", "  Fees / dues:  2026 ", 3), `Fees dues 2026 v3 - ${id}.jpg`);
  assert.equal(receiptFilename(id, "image/jpeg", "   ", 1), `${id}.jpg`);
  assert.equal(receiptFilename(id, "image/jpeg", "x".repeat(300), 1).length, 150 + " v1 - ".length + id.length + ".jpg".length);
  assert.throws(() => receiptFilename(id, "application/pdf", "Title", 1), /JPEG, PNG or WebP/);
});
