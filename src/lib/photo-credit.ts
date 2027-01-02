/** Attribution for a photo that needs it, such as one under a Creative Commons license. */
export interface PhotoCredit {
  author: string | null;
  sourceUrl: string | null;
  license: string | null;
  licenseUrl: string | null;
}

const MAX_TEXT = 200;
const MAX_URL = 500;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim().slice(0, MAX_TEXT) || null;
}

/** Only https links are kept, since the value is rendered as a link on public pages. */
function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Reads the credit fields of an upload. */
export function parsePhotoCredit(form: FormData) {
  return {
    creditAuthor: text(form.get("credit_author")),
    creditSourceUrl: httpsUrl(form.get("credit_source_url")),
    creditLicense: text(form.get("credit_license")),
    creditLicenseUrl: httpsUrl(form.get("credit_license_url")),
  };
}

/** Returns the credit stored on a file record, or null when it has none. */
export function photoCredit(
  file:
    | {
        creditAuthor?: string | null;
        creditSourceUrl?: string | null;
        creditLicense?: string | null;
        creditLicenseUrl?: string | null;
      }
    | null
    | undefined
): PhotoCredit | null {
  if (!file?.creditAuthor && !file?.creditSourceUrl && !file?.creditLicense) return null;
  return {
    author: file.creditAuthor ?? null,
    sourceUrl: file.creditSourceUrl ?? null,
    license: file.creditLicense ?? null,
    licenseUrl: file.creditLicenseUrl ?? null,
  };
}
