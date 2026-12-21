/** Evidence is untrusted input, not proof that a claim or license is accurate. */
export interface FieldEvidence {
  url: string;
  organization: string;
  pageTitle: string;
  verifiedAt: string;
  fields: string[];
  excerpt: string;
}

export type PhotoLicense =
  | "public-domain"
  | "CC0-1.0"
  | "CC-BY-4.0"
  | "CC-BY-SA-4.0"
  | "CC-BY-ND-4.0"
  | "CC-BY-NC-4.0"
  | "permission"
  | "unknown";

export interface PhotoEvidence {
  sourceUrl: string;
  license: PhotoLicense;
  licenseEvidenceUrl: string;
  creator: string;
  rightsHolder: string;
  attribution: string;
  verifiedAt: string;
}

function nonempty(value: unknown, max = 1000): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

/** Syntax only; do not download these URLs without separate SSRF protection. */
export function isEvidenceUrl(value: unknown): value is string {
  if (!nonempty(value, 2048)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function verifiedDate(value: unknown, now: Date): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value <= now.toISOString().slice(0, 10)
  );
}

function validFieldEvidence(value: unknown, now: Date): value is FieldEvidence {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<FieldEvidence>;
  return (
    isEvidenceUrl(item.url) &&
    nonempty(item.organization, 200) &&
    nonempty(item.pageTitle, 300) &&
    verifiedDate(item.verifiedAt, now) &&
    nonempty(item.excerpt, 500) &&
    Array.isArray(item.fields) &&
    item.fields.length > 0 &&
    item.fields.length <= 100 &&
    item.fields.every((field) => nonempty(field, 100))
  );
}

/** Pass canonical field paths for every factual, provided value after input schema validation.
 * Unknown/null fields are not claims; false, 0 and explicitly empty lists ARE claims.
 * Server-derived metadata is excluded by the caller, not by untrusted agent input.
 */
export function validateFieldEvidence(
  suppliedFields: readonly string[],
  evidence: unknown,
  now = new Date()
): string[] {
  if (!Array.isArray(evidence) || evidence.length === 0 || evidence.length > 100) {
    return ["Provide between 1 and 100 field evidence records."];
  }
  if (!evidence.every((item) => validFieldEvidence(item, now))) {
    return ["Invalid evidence metadata: provide HTTPS URL, organization, title, verified date, excerpt and fields."];
  }
  const expected = new Set(suppliedFields);
  const covered = new Set(evidence.flatMap((item: FieldEvidence) => item.fields));
  const problems: string[] = [];
  for (const field of expected) {
    if (!covered.has(field)) problems.push(`Missing evidence for ${field}`);
  }
  for (const field of covered) {
    if (!expected.has(field)) problems.push(`Evidence references an unknown or unsupplied field: ${field}`);
  }
  return problems;
}

export function validatePhotoEvidence(value: unknown, now = new Date()): string[] {
  if (!value || typeof value !== "object") return ["Photo rights evidence is required."];
  const item = value as Partial<PhotoEvidence>;
  const errors: string[] = [];
  if (!isEvidenceUrl(item.sourceUrl)) errors.push("Original HTTPS source URL is required.");
  if (!isEvidenceUrl(item.licenseEvidenceUrl)) errors.push("HTTPS license evidence URL is required.");
  if (!nonempty(item.creator, 300)) errors.push("Creator or documented unknown creator is required.");
  if (!nonempty(item.rightsHolder, 300)) errors.push("Rights holder or documented rights status is required.");
  if (!nonempty(item.attribution, 1000)) errors.push("Attribution or documented no-credit requirement is required.");
  if (!verifiedDate(item.verifiedAt, now)) errors.push("A valid verification date is required.");
  // Start conservatively; SA/ND and direct permission require a policy review before enabling.
  if (!["public-domain", "CC0-1.0", "CC-BY-4.0"].includes(item.license ?? "")) {
    errors.push("License is not eligible for automated submission; retain the evidence for manual review.");
  }
  return errors;
}
