import { describe, expect, it } from "vitest";
import { parsePhotoCredit, photoCredit } from "./photo-credit";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

describe("parsePhotoCredit", () => {
  it("keeps trimmed text and https links", () => {
    expect(
      parsePhotoCredit(
        form({
          credit_author: " Jane Doe ",
          credit_source_url: "https://example.org/photo",
          credit_license: "CC BY-SA 4.0",
          credit_license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
        })
      )
    ).toEqual({
      creditAuthor: "Jane Doe",
      creditSourceUrl: "https://example.org/photo",
      creditLicense: "CC BY-SA 4.0",
      creditLicenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    });
  });

  it("drops links that are not https", () => {
    const credit = parsePhotoCredit(
      form({ credit_source_url: "javascript:alert(1)", credit_license_url: "not a url" })
    );
    expect(credit.creditSourceUrl).toBeNull();
    expect(credit.creditLicenseUrl).toBeNull();
  });
});

describe("photoCredit", () => {
  it("is null when a file has no credit", () => {
    expect(photoCredit({ creditAuthor: null, creditLicense: null })).toBeNull();
    expect(photoCredit(undefined)).toBeNull();
  });

  it("returns the stored credit", () => {
    expect(photoCredit({ creditAuthor: "Jane Doe" })?.author).toBe("Jane Doe");
  });
});
