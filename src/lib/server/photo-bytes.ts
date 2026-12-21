export const MAX_STAGED_PHOTO_SIZE = 10 * 1024 * 1024;

export type StagedPhotoMime = "image/jpeg" | "image/png" | "image/webp";

/** Basic signature screening; not a complete image decoder or malware/metadata scanner. */
export function detectPhotoMime(bytes: Uint8Array): StagedPhotoMime | null {
  if (bytes.length < 12 || bytes.length > MAX_STAGED_PHOTO_SIZE) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) {
    return "image/jpeg";
  }
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => bytes[i] === byte)) {
    return "image/png";
  }
  if (String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") {
    return "image/webp";
  }
  return null;
}

export function requirePhotoMime(bytes: Uint8Array, declared: string): StagedPhotoMime {
  const mime = detectPhotoMime(bytes);
  const normalized = declared === "image/jpg" ? "image/jpeg" : declared;
  if (!mime || normalized !== mime) throw new Error("Photo type does not match permitted image bytes");
  return mime;
}

export function selectPrivateBucket(staging: string | undefined, published: string | undefined): string {
  if (!staging?.trim() || !published?.trim() || staging.trim() === published.trim()) {
    throw new Error("A separate private staging bucket is required");
  }
  return staging.trim();
}
