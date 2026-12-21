import { test } from "vitest";
import assert from "node:assert/strict";
import { stripWebpMetadata, normalizePhoto, type PhotoDecoder } from "./licensed-photo-format";

function webp(chunks: Array<[string, number[]]>) {
  const size = 12 + chunks.reduce((s, [, data]) => s + 8 + data.length + data.length % 2, 0);
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, size - 8, true);
  let pos = 12;
  for (const [tag, data] of chunks) {
    bytes.set(new TextEncoder().encode(tag), pos);
    view.setUint32(pos + 4, data.length, true);
    bytes.set(data, pos + 8);
    pos += 8 + data.length + data.length % 2;
  }
  return bytes;
}

test("static WebP output discards all non-pixel metadata chunks and updates container size", () => {
  const extended = [0x2c, 0, 0, 0, 10, 0, 0, 10, 0, 0];
  const bytes = webp([["VP8X", extended], ["ICCP", [1]], ["VP8 ", [1, 2, 3]], ["EXIF", [4]], ["XMP ", [5]], ["JUNK", [6]]]);
  const cleaned = stripWebpMetadata(bytes);
  assert.deepEqual(cleaned, webp([["VP8X", [0, ...extended.slice(1)]], ["VP8 ", [1, 2, 3]]]));
});

test("rejects animation, duplicate frames and corrupt lengths", () => {
  assert.throws(() => stripWebpMetadata(webp([["ANIM", [0]], ["VP8 ", [1]]])));
  assert.throws(() => stripWebpMetadata(webp([["VP8 ", [1]], ["VP8L", [2]]])));
  const bytes = webp([["VP8 ", [1]]]);
  bytes[4] = 0;
  assert.throws(() => stripWebpMetadata(bytes));
  assert.throws(() => stripWebpMetadata(webp([["EXIF", [1]]])));
  assert.throws(() => stripWebpMetadata(webp([["VP8X", [0, 0, 0, 0, 0, 16, 0, 0, 0, 0]], ["VP8 ", [1]]])));
});

test("normalizer invokes trusted decoder and fails closed on incorrect output type", async () => {
  const jpeg = new File([Uint8Array.from([255,216,255,0,0,0,0,0,0,0,255,217])], "x.jpg", { type: "image/jpeg" });
  const output = webp([["VP8 ", [1, 2]], ["EXIF", [3]]]);
  let invoked = false;
  const decoder: PhotoDecoder = { input: () => ({ transform: (options) => {
    assert.equal(options.height, 2048);
    return { output: async (options) => {
      invoked = true;
      assert.equal(options.anim, false);
      return { response: () => new Response(output, { headers: { "Content-Type": "image/webp" } }) };
    }};
  }})};
  const file = await normalizePhoto(jpeg, decoder);
  assert.equal(invoked, true);
  assert.equal(file.type, "image/webp");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), webp([["VP8 ", [1, 2]]]));
  await assert.rejects(normalizePhoto(new File(["svg"], "x.svg", {type:"image/svg+xml"}), decoder));
});
