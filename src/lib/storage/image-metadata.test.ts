import { describe, expect, it } from "vitest";
import { stripImageMetadata } from "./image-metadata";

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
];
// prettier-ignore
const exif = (orientation: number) => segment(0xe1, [
  ...text("Exif\0\0"), ...text("II"), 42, 0, 8, 0, 0, 0,
  1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0,
  0, 0, 0, 0, ...text("GPS-HERE"),
]);
const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34];
const jpeg = (...segments: number[][]) =>
  new Uint8Array([0xff, 0xd8, ...segments.flat(), ...scan, 0xff, 0xd9, ...text("TRAILER")]);
const asText = (bytes: Uint8Array) => String.fromCharCode(...bytes);

describe("stripImageMetadata", () => {
  it("removes JPEG metadata and trailing data but keeps the orientation", () => {
    const result = stripImageMetadata(jpeg(exif(6), segment(0xfe, text("NOTE"))))!;
    const out = asText(result.bytes);
    expect(result.mimeType).toBe("image/jpeg");
    for (const gone of ["GPS-HERE", "NOTE", "TRAILER"]) expect(out).not.toContain(gone);
    expect(out).toContain("Exif");
    // Orientation tag (0x0112), type SHORT, count 1, value 6.
    expect(asText(result.bytes)).toContain(
      asText(new Uint8Array([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))
    );
    expect([...result.bytes.slice(-6)]).toEqual([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]);
  });

  it("adds no Exif block to an upright JPEG", () => {
    expect(asText(stripImageMetadata(jpeg(exif(1)))!.bytes)).not.toContain("Exif");
  });

  it("keeps only colour profiles among JPEG APP2 segments", () => {
    const input = jpeg(
      segment(0xe2, text("ICC_PROFILE\0KEEP-PROFILE")),
      segment(0xe2, text("FPXR\0SERIAL-123")),
      segment(0xe2, text("MPF\0FRAMES"))
    );
    const out = asText(stripImageMetadata(input)!.bytes);
    expect(out).toContain("KEEP-PROFILE");
    expect(out).not.toContain("SERIAL-123");
    expect(out).not.toContain("FRAMES");
  });

  it("keeps the orientation of a rotated WebP and nothing else from its Exif", () => {
    const chunk = (type: string, body: number[]) => [...text(type), body.length, 0, 0, 0, ...body];
    // prettier-ignore
    const tiff = [
      ...text("II"), 42, 0, 8, 0, 0, 0,
      1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0,
      0, 0, 0, 0, ...text("GPS!"),
    ];
    const body = [
      ...text("WEBP"),
      ...chunk("VP8X", [0x0c, 0, 0, 0, 1, 0, 0, 1, 0, 0]),
      ...chunk("VP8 ", [1, 2]),
      ...chunk("EXIF", tiff),
    ];
    const result = stripImageMetadata(
      new Uint8Array([...text("RIFF"), body.length, 0, 0, 0, ...body])
    )!;
    const out = asText(result.bytes);
    expect(out).not.toContain("GPS!");
    expect(result.bytes[20]).toBe(0x08); // VP8X: Exif present, XMP not
    expect(out).toContain(asText(new Uint8Array([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])));
    expect(result.bytes[4]).toBe(result.bytes.length - 8);
  });

  it("removes PNG text chunks", () => {
    const chunk = (type: string, body: number[]) => [
      0,
      0,
      0,
      body.length,
      ...text(type),
      ...body,
      0,
      0,
      0,
      0,
    ];
    const png = new Uint8Array([
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...chunk("IHDR", []),
      ...chunk("tEXt", text("GPS-HERE")),
      ...chunk("prVt", text("GPS-HERE")),
      ...chunk("IEND", []),
    ]);
    expect(asText(stripImageMetadata(png)!.bytes)).not.toContain("GPS-HERE");
  });

  it("keeps the orientation of a rotated PNG", () => {
    const chunk = (type: string, body: number[]) => [
      0,
      0,
      0,
      body.length,
      ...text(type),
      ...body,
      0,
      0,
      0,
      0,
    ];
    // prettier-ignore
    const tiff = [
      ...text("II"), 42, 0, 8, 0, 0, 0,
      1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0,
      0, 0, 0, 0, ...text("GPS!"),
    ];
    const png = new Uint8Array([
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...chunk("IHDR", []),
      ...chunk("eXIf", tiff),
      ...chunk("IEND", []),
    ]);
    const out = asText(stripImageMetadata(png)!.bytes);
    expect(out).not.toContain("GPS!");
    expect(out).toContain(asText(new Uint8Array([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])));
    expect(out.indexOf("eXIf")).toBeGreaterThan(out.indexOf("IHDR"));
  });

  it("removes WebP Exif and fixes the container size", () => {
    const chunk = (type: string, body: number[]) => [...text(type), body.length, 0, 0, 0, ...body];
    const body = [...text("WEBP"), ...chunk("VP8 ", [1, 2]), ...chunk("EXIF", text("GPSX"))];
    const result = stripImageMetadata(
      new Uint8Array([...text("RIFF"), body.length, 0, 0, 0, ...body])
    )!;
    expect(asText(result.bytes)).not.toContain("GPSX");
    expect(result.bytes[4]).toBe(result.bytes.length - 8);
  });

  it("rejects anything that is not a complete image", () => {
    expect(stripImageMetadata(new Uint8Array(text("<html>")))).toBeNull();
    expect(stripImageMetadata(jpeg(exif(6)).slice(0, 20))).toBeNull();
  });
});
