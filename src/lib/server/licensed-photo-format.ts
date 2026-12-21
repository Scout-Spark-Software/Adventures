import { MAX_STAGED_PHOTO_SIZE, requirePhotoMime } from "./photo-bytes";

/** Only a trusted decoder may produce input for this post-processing step.
 * Retain the static WebP pixel chunks and discard container metadata, including
 * EXIF, XMP and C2PA. Reject animation, malformed lengths and ambiguous frames.
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  requirePhotoMime(bytes, "image/webp");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== bytes.length - 8) throw new Error("Invalid WebP length");
  const chunks: Uint8Array[] = [];
  let frames = 0;
  let extended = false;
  let alpha = false;
  for (let pos = 12; pos < bytes.length;) {
    if (pos + 8 > bytes.length) throw new Error("Truncated WebP");
    const kind = String.fromCharCode(...bytes.subarray(pos, pos + 4));
    const size = view.getUint32(pos + 4, true);
    const end = pos + 8 + size + (size % 2);
    if (end > bytes.length) throw new Error("Invalid WebP chunk length");
    const chunk = bytes.slice(pos, end);
    if (size % 2) chunk[chunk.length - 1] = 0;
    if (kind === "ANIM" || kind === "ANMF") throw new Error("Animated photos are unsupported");
    if (kind === "VP8X") {
      if (extended || pos !== 12 || size !== 10 || (chunk[8] & 2)) throw new Error("Invalid WebP header");
      extended = true;
      // Preserve only alpha feature bit; discard metadata flags and reserved bits.
      chunk[8] &= 0x10;
      chunk.fill(0, 9, 12);
      const width = 1 + chunk[12] + 256 * chunk[13] + 65536 * chunk[14];
      const height = 1 + chunk[15] + 256 * chunk[16] + 65536 * chunk[17];
      if (width > 2048 || height > 2048) throw new Error("Image exceeds dimension limit");
      chunks.push(chunk);
    } else if (kind === "ALPH") {
      if (!extended || alpha || frames || !size) throw new Error("Invalid alpha chunk");
      alpha = true;
      chunks.push(chunk);
    } else if (kind === "VP8 " || kind === "VP8L") {
      if (++frames !== 1 || !size || (kind === "VP8L" && alpha)) throw new Error("Invalid WebP frame");
      chunks.push(chunk);
    }
    pos = end;
  }
  if (frames !== 1) throw new Error("Missing image frame");
  const size = 12 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (size > MAX_STAGED_PHOTO_SIZE) throw new Error("Image exceeds size limit");
  const output = new Uint8Array(size);
  output.set(bytes.subarray(0, 12));
  new DataView(output.buffer).setUint32(4, size - 8, true);
  let offset = 12;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export interface PhotoDecoder {
  input(stream: ReadableStream<Uint8Array>): {
    transform(options: { width: number; height: number; fit: "scale-down" }): {
      output(options: { format: "image/webp"; quality: number; anim: false }): Promise<{ response(): Response }>;
    };
  };
}

export async function normalizePhoto(file: File, decoder: PhotoDecoder): Promise<File> {
  if (!file.size || file.size > MAX_STAGED_PHOTO_SIZE) throw new Error("Invalid photo size");
  requirePhotoMime(new Uint8Array(await file.arrayBuffer()), file.type);
  const result = await decoder.input(file.stream()).transform({
    width: 2048, height: 2048, fit: "scale-down",
  }).output({ format: "image/webp", quality: 85, anim: false });
  const response = result.response();
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/webp") {
    throw new Error("Photo decoding failed");
  }
  const bytes = stripWebpMetadata(new Uint8Array(await response.arrayBuffer()));
  // Copy into an ArrayBuffer-backed view for DOM File typings.
  return new File([Uint8Array.from(bytes)], "reviewed-photo.webp", { type: "image/webp" });
}
