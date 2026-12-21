import { parseAlterationValue, isJsonAlterationField, type ListingType } from "../alteration-values";
import { isAllowedAlterationField } from "../../allowed-fields";
import { validateFieldEvidence, type FieldEvidence } from "./evidence";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type ProposalFields = Record<string, JsonValue>;
export const LISTING_TYPES = ["hike", "camping_site", "backpacking"] as const;
export const MAX_PROPOSAL_BYTES = 128 * 1024;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const LOCATION_FIELDS = ["address", "city", "state", "country", "postalCode", "latitude", "longitude"] as const;
const BOOL = ["waterSources", "dogFriendly", "reservationRequired"];
const NUM = ["distance", "duration", "elevation", "costPerNight", "baseFee", "numberOfDays", "numberOfNights"];
const UNITS = [["distance","distanceUnit"],["duration","durationUnit"],["elevation","elevationUnit"]] as const;
const CAMP_REQUIRED = ["petPolicy", "siteType", "firePolicy"];

export type Proposal = {
  entityType: ListingType;
  runId: string;
  idempotencyKey: string;
  fields: ProposalFields;
  evidence: FieldEvidence[];
} & ({ operation: "create"; targetId: null; expectedUpdatedAt: null } |
     { operation: "alter"; targetId: string; expectedUpdatedAt: string });

export function isListingType(value: unknown): value is ListingType {
  return (LISTING_TYPES as readonly unknown[]).includes(value);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error("Expected a JSON object");
  return value as Record<string, unknown>;
}

function exactKeys(item: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(item).some((k) => !allowed.includes(k))) throw new Error("Unrecognized proposal field");
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("Invalid text value");
  return value.trim();
}

function locationValue(value: unknown, creating: boolean): JsonValue {
  const loc = object(value);
  exactKeys(loc, LOCATION_FIELDS);
  const normalized: Record<string, JsonValue> = {};
  for (const field of LOCATION_FIELDS) {
    const v = loc[field];
    if (v === undefined) continue;
    if (v === null) { normalized[field] = null; continue; }
    if (field === "latitude" || field === "longitude") {
      if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > (field === "latitude" ? 90 : 180)) throw new Error("Invalid coordinates");
      normalized[field] = v;
    } else {
      normalized[field] = text(v, field === "address" ? 300 : field === "postalCode" ? 40 : 150);
    }
  }
  if ((normalized.latitude != null) !== (normalized.longitude != null)) throw new Error("Coordinates must be supplied together");
  if (!creating) {
    // Legacy location alteration applies a replacement; require explicit, complete
    // supported location data so a partial proposal cannot silently erase fields.
    if (LOCATION_FIELDS.some((key) => normalized[key] == null)) throw new Error("A location alteration requires all location fields");
    parseAlterationValue("hike", "location", JSON.stringify(normalized));
  }
  return normalized;
}

function normalizeField(type: ListingType, field: string, value: unknown, creating: boolean): JsonValue {
  if (!creating && UNITS.some(([, unit]) => field === unit)) throw new Error("Unit changes require paired measurement review");
  if (field === "location") {
    if (creating && value === null) return null;
    return locationValue(value, creating);
  }
  const allowedType = type === "camping_site" ? "campingSite" : type;
  // Council assignment is an internal reference, not a sourced fact. Reviewers can
  // select it in a future materialization workflow. Reject unsupported identifiers.
  if (field === "councilId" || !isAllowedAlterationField(field, allowedType)) throw new Error("Field is not allowed: " + field);
  if (value === null && creating) return null;
  if (value === null) throw new Error("Unknown data cannot overwrite an existing fact");
  if (BOOL.includes(field)) {
    if (typeof value !== "boolean") throw new Error("Expected boolean: " + field);
    return value;
  }
  if (NUM.includes(field)) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Expected finite number: " + field);
    parseAlterationValue(type, field, String(value));
    if ((field === "costPerNight" || field === "baseFee") && Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) throw new Error("Fee must have at most two decimal places");
    return value;
  }
  if (field === "amenities" || field === "facilities") {
    const flags = Object.entries(object(value));
    if (!flags.length || flags.length > 100) throw new Error("Expected verified camping attributes");
    const result: Record<string, boolean> = {};
    for (const [key, flag] of flags) {
      if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,70}$/.test(key) || typeof flag !== "boolean")
        throw new Error("Invalid camping attribute");
      result[key] = flag;
    }
    return result;
  }
  if (isJsonAlterationField(field)) {
    if (!Array.isArray(value)) throw new Error("Expected array: " + field);
    const parsed = parseAlterationValue(type, field, JSON.stringify(value));
    return parsed as JsonValue;
  }
  const normalized = text(value, field === "description" ? 12000 : field === "name" ? 300 : 3000);
  parseAlterationValue(type, field, normalized);
  return normalized;
}

/** Derive evidence paths from the normalized facts; unknown values are not claims.
 * Arrays are atomic facts, including explicitly empty arrays. */
export function factualFields(fields: ProposalFields): ProposalFields {
  const claims: ProposalFields = {};
  for (const [field, value] of Object.entries(fields)) {
    if (value === null) continue;
    if (["location", "amenities", "facilities"].includes(field) && typeof value === "object" && !Array.isArray(value)) {
      for (const [part, partValue] of Object.entries(value)) if (partValue !== null) claims[field + "." + part] = partValue;
    } else claims[field] = value;
  }
  return claims;
}

/** Missing mandatory facts can be stored privately; never fill them with defaults. */
export function materializationBlockers(proposal: Pick<Proposal, "operation" | "entityType" | "fields">): string[] {
  if (proposal.operation !== "create") return [];
  const fields = proposal.fields;
  const missing = ["name", ...(proposal.entityType === "camping_site" ? CAMP_REQUIRED : [])]
    .filter((field) => fields[field] == null);
  for (const [measurement, unit] of UNITS) {
    if (fields[measurement] != null && fields[unit] == null) missing.push(unit);
    if (fields[unit] != null && fields[measurement] == null) missing.push(measurement);
  }
  return missing;
}

export function validateProposal(input: unknown, now = new Date()): Proposal {
  const root = object(input);
  exactKeys(root, ["operation", "entityType", "targetId", "expectedUpdatedAt", "runId", "idempotencyKey", "fields", "evidence"]);
  if (new TextEncoder().encode(JSON.stringify(root)).length > MAX_PROPOSAL_BYTES) throw new Error("Proposal too large");
  if (!isListingType(root.entityType)) throw new Error("Invalid listing type");
  if (root.operation !== "create" && root.operation !== "alter") throw new Error("Invalid operation");
  const creating = root.operation === "create";
  if (typeof root.runId !== "string" || !KEY.test(root.runId) ||
      typeof root.idempotencyKey !== "string" || !KEY.test(root.idempotencyKey)) throw new Error("Invalid run ID or idempotency key");
  if (creating && (root.targetId != null || root.expectedUpdatedAt != null)) throw new Error("New listing cannot specify a target or version");
  if (!creating && (typeof root.targetId !== "string" || !UUID.test(root.targetId) ||
      typeof root.expectedUpdatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(root.expectedUpdatedAt) ||
      Number.isNaN(Date.parse(root.expectedUpdatedAt)) || new Date(root.expectedUpdatedAt).toISOString() !== root.expectedUpdatedAt)) throw new Error("Alteration requires an existing listing and observed UTC version");
  const incoming = object(root.fields);
  if (!creating && Object.keys(incoming).length !== 1) throw new Error("Submit exactly one alteration field at a time");
  const fields: ProposalFields = {};
  for (const [field, value] of Object.entries(incoming)) fields[field] = normalizeField(root.entityType, field, value, creating);
  if (creating && (typeof fields.name !== "string" || !fields.name.trim())) throw new Error("Listing name is required");
  const claims = factualFields(fields);
  if (Object.keys(claims).length > 200) throw new Error("Too many individual claims");
  if (!Object.keys(claims).length) throw new Error("Proposal requires at least one factual claim");
  const problems = validateFieldEvidence(Object.keys(claims), root.evidence, now);
  if (problems.length) throw new Error(problems.join("; "));
  const evidence = (root.evidence as FieldEvidence[]).map((entry) => {
    exactKeys(object(entry), ["url", "organization", "pageTitle", "verifiedAt", "fields", "excerpt"]);
    return { url: new URL(entry.url).href, organization: entry.organization.trim(),
      pageTitle: entry.pageTitle.trim(), verifiedAt: entry.verifiedAt,
      fields: [...new Set(entry.fields)].sort(), excerpt: entry.excerpt.trim() };
  });
  const common = { entityType: root.entityType, runId: root.runId, idempotencyKey: root.idempotencyKey, fields, evidence };
  return creating ? { ...common, operation: "create", targetId: null, expectedUpdatedAt: null } :
    { ...common, operation: "alter", targetId: (root.targetId as string).toLowerCase(), expectedUpdatedAt: root.expectedUpdatedAt as string };
}

/** Canonical JSON for hashing. Object key order is immaterial, array order is preserved. */
export function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

export async function proposalHash(proposal: Proposal): Promise<string> {
  const { idempotencyKey: _key, ...body } = proposal;
  const bytes = new TextEncoder().encode(canonicalJson(body as unknown as JsonValue));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
