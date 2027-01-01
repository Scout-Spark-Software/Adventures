/**
 * Removes metadata (GPS position, capture time, device details) from uploaded photos.
 * Pixels are untouched. A JPEG keeps its orientation so phone photos still display upright.
 */

export interface CleanImage {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Only chunks that affect how the picture looks are kept, so unknown metadata is dropped too.
// prettier-ignore
const PNG_KEPT_CHUNKS = [
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP",
  "bKGD", "pHYs", "hIST", "sPLT", "acTL", "fcTL", "fdAT",
];
const WEBP_KEPT_CHUNKS = ["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"];

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Returns null when the bytes are not a well-formed JPEG, PNG or WebP. */
export function stripImageMetadata(bytes: Uint8Array): CleanImage | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const cleaned = stripJpeg(bytes);
    return cleaned && { bytes: cleaned, mimeType: "image/jpeg" };
  }
  if (PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    const cleaned = stripPng(bytes);
    return cleaned && { bytes: cleaned, mimeType: "image/png" };
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    const cleaned = stripWebp(bytes);
    return cleaned && { bytes: cleaned, mimeType: "image/webp" };
  }
  return null;
}

/** Reads the orientation tag from Exif data starting at its TIFF header. */
function readOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = ascii(tiff, 0, 2) === "II";
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > tiff.length) return null;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** Exif data holding the orientation tag and nothing else. */
function orientationTiff(orientation: number): number[] {
  // prettier-ignore
  return [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF header
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // no further IFDs
  ];
}

function orientationSegment(orientation: number): Uint8Array {
  // APP1 marker, length, "Exif\0\0", data
  return new Uint8Array([
    ...[0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00],
    ...orientationTiff(orientation),
  ]);
}

function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let orientation: number | null = null;
  let i = 2;

  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      // End of image. Anything after it (extra frames, motion clips) is dropped.
      parts.push(bytes.subarray(i, i + 2));
      const exif = orientation && orientation !== 1 ? [orientationSegment(orientation)] : [];
      return concat([bytes.subarray(0, 2), ...exif, ...parts]);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }

    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    let end = i + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    const segment = bytes.subarray(i, end);

    if (marker === 0xe1 && ascii(segment, 4, 6) === "Exif\0\0") {
      orientation ??= readOrientation(segment.subarray(10));
    }
    // Of the application segments, keep only JFIF (E0), ICC colour profiles (E2) and
    // Adobe (EE). E2 also carries FlashPix and multi-picture data, which go.
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const isKeptApp =
      (marker === 0xe0 && ascii(segment, 4, 5) === "JFIF\0") ||
      (marker === 0xee && ascii(segment, 4, 5) === "Adobe") ||
      (marker === 0xe2 && ascii(segment, 4, 12) === "ICC_PROFILE\0");
    const isComment = marker === 0xfe;

    if (marker === 0xda) {
      // Start of scan: copy the compressed data that follows, up to the next real marker.
      while (end + 1 < bytes.length) {
        const next = bytes[end + 1];
        const isData = next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7);
        if (bytes[end] === 0xff && !isData) break;
        end++;
      }
      parts.push(bytes.subarray(i, end));
    } else if ((!isApp || isKeptApp) && !isComment) {
      parts.push(segment);
    }
    i = end;
  }
  return null;
}

/** CRC-32 as PNG chunks use it. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function orientationPngChunk(orientation: number): Uint8Array {
  const tiff = orientationTiff(orientation);
  const chunk = new Uint8Array(12 + tiff.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, tiff.length);
  chunk.set([0x65, 0x58, 0x49, 0x66, ...tiff], 4); // "eXIf"
  view.setUint32(8 + tiff.length, crc32(chunk.subarray(4, 8 + tiff.length)));
  return chunk;
}

function stripPng(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let orientation: number | null = null;
  let i = 8;

  while (i + 12 <= bytes.length) {
    const end = i + 12 + view.getUint32(i);
    if (end > bytes.length) return null;
    const type = ascii(bytes, i + 4, 4);
    if (type === "eXIf") orientation ??= readOrientation(bytes.subarray(i + 8, end - 4));
    if (PNG_KEPT_CHUNKS.includes(type)) parts.push(bytes.subarray(i, end));
    if (type === "IEND") {
      // The signature and IHDR come first; an orientation goes right after them.
      if (orientation && orientation !== 1) parts.splice(2, 0, orientationPngChunk(orientation));
      return concat(parts);
    }
    i = end;
  }
  return null;
}

function stripWebp(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = 8 + view.getUint32(4, true);
  if (riffEnd > bytes.length) return null;

  const chunks: { type: string; data: Uint8Array }[] = [];
  let orientation: number | null = null;
  let i = 12;
  while (i + 8 <= riffEnd) {
    const size = view.getUint32(i + 4, true);
    if (i + 8 + size > riffEnd) return null;
    const end = Math.min(i + 8 + size + (size % 2), riffEnd);
    const type = ascii(bytes, i, 4);
    if (type === "EXIF") {
      // Some encoders prefix the TIFF data with the JPEG-style "Exif\0\0".
      const data = bytes.subarray(i + 8, i + 8 + size);
      orientation ??= readOrientation(ascii(data, 0, 6) === "Exif\0\0" ? data.subarray(6) : data);
    } else if (WEBP_KEPT_CHUNKS.includes(type)) {
      chunks.push({ type, data: bytes.subarray(i, end) });
    }
    i = end;
  }
  if (chunks.length === 0) return null;

  // Only an extended (VP8X) file can carry Exif, so only there can orientation apply.
  const keepOrientation =
    orientation !== null && orientation !== 1 && chunks.some((c) => c.type === "VP8X");
  const parts = chunks.map(({ type, data }) => {
    if (type !== "VP8X") return data;
    const chunk = data.slice();
    chunk[8] &= ~0x0c; // clear the "has Exif" and "has XMP" flags
    if (keepOrientation) chunk[8] |= 0x08;
    return chunk;
  });
  if (keepOrientation) {
    const tiff = orientationTiff(orientation!);
    parts.push(
      new Uint8Array([0x45, 0x58, 0x49, 0x46, tiff.length, 0, 0, 0, ...tiff]) // "EXIF"
    );
  }

  const body = concat(parts);
  const header = bytes.slice(0, 12);
  new DataView(header.buffer).setUint32(4, body.length + 4, true);
  return concat([header, body]);
}
