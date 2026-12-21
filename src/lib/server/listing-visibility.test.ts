import { test } from "vitest";
import assert from "node:assert/strict";
import { canOpenListingEdit, canReadListingFiles } from "./listing-visibility";

const owner = { id: "owner", role: "member" } as const;
const other = { id: "other", role: "member" } as const;
const admin = { id: "admin", role: "admin" } as const;
const pending = { createdBy: owner.id, status: "pending" } as const;
const rejected = { ...pending, status: "rejected" } as const;
const approved = { ...pending, status: "approved" } as const;

test("private file metadata is available only to admins and the pending listing owner", () => {
  assert.equal(canReadListingFiles(pending, null), false);
  assert.equal(canReadListingFiles(pending, other), false);
  assert.equal(canReadListingFiles(pending, owner), true);
  assert.equal(canReadListingFiles(pending, admin), true);
  assert.equal(canReadListingFiles(rejected, owner), false);
  assert.equal(canReadListingFiles(undefined, admin), false);
  assert.equal(canReadListingFiles(approved, null), true);
});

test("suggestion forms do not disclose unpublished listings to members", () => {
  assert.equal(canOpenListingEdit(pending, other), false);
  assert.equal(canOpenListingEdit(pending, owner), false);
  assert.equal(canOpenListingEdit(rejected, other), false);
  assert.equal(canOpenListingEdit(pending, admin), true);
  assert.equal(canOpenListingEdit(approved, other), true);
  assert.equal(canOpenListingEdit(approved, null), false);
});
