import { test } from "vitest";
import assert from "node:assert/strict";
import { requirePhotoMime, detectPhotoMime, selectPrivateBucket, MAX_STAGED_PHOTO_SIZE } from "./photo-bytes";

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
const webp = new TextEncoder().encode("RIFF0000WEBP");

test("signature screen recognizes allowed formats and rejects mismatched declarations", () => {
  assert.equal(requirePhotoMime(png, "image/png"), "image/png");
  assert.equal(requirePhotoMime(jpeg, "image/jpg"), "image/jpeg");
  assert.equal(requirePhotoMime(webp, "image/webp"), "image/webp");
  assert.throws(() => requirePhotoMime(png, "image/jpeg"));
  assert.throws(() => requirePhotoMime(png, "image/svg+xml"));
  assert.equal(detectPhotoMime(new TextEncoder().encode("<svg>test</svg>")), null);
  assert.equal(detectPhotoMime(new Uint8Array(MAX_STAGED_PHOTO_SIZE + 1)), null);
  assert.equal(detectPhotoMime(new Uint8Array(0)), null);
});

test("photo staging cannot fall back to the published bucket", () => {
  assert.equal(selectPrivateBucket("private", "public"), "private");
  assert.throws(() => selectPrivateBucket(undefined, "public"));
  assert.throws(() => selectPrivateBucket("public", "public"));
  assert.throws(() => selectPrivateBucket("private", undefined));
});
