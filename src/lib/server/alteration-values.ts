import { isAllowedAlterationField } from "../allowed-fields";
import { parseLocationValue } from "./location-alteration";

export type ListingType = "hike" | "camping_site" | "backpacking";
export type ReviewStatus = "approved" | "rejected";
export type ReviewType = ListingType | "alteration";

export function isReviewType(value: unknown): value is ReviewType {
  return (
    value === "hike" ||
    value === "camping_site" ||
    value === "backpacking" ||
    value === "alteration"
  );
}

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return value === "approved" || value === "rejected";
}

export function getAlterationTarget(value: {
  hikeId: string | null;
  campingSiteId: string | null;
  backpackingId: string | null;
}): { type: ListingType; id: string } | null {
  const candidates: { type: ListingType; id: string | null }[] = [
    { type: "hike" as const, id: value.hikeId },
    { type: "camping_site" as const, id: value.campingSiteId },
    { type: "backpacking" as const, id: value.backpackingId },
  ];
  const refs = candidates.filter((ref): ref is { type: ListingType; id: string } => !!ref.id);
  return refs.length === 1 ? refs[0] : null;
}

const enumValues: Record<string, readonly string[]> = {
  difficulty: ["easy", "moderate", "hard", "very_hard"],
  distanceUnit: ["miles", "kilometers"],
  durationUnit: ["minutes", "hours"],
  elevationUnit: ["feet", "meters"],
  trailType: ["loop", "out_and_back", "point_to_point"],
  petPolicy: ["allowed", "not_allowed", "restricted"],
  firePolicy: ["allowed", "not_allowed", "fire_pits_only", "seasonal"],
  siteType: ["public", "private", "public_private_partnership"],
  campingStyle: ["dispersed", "designated_sites", "hut_to_hut"],
};
const booleanFields = ["waterSources", "dogFriendly", "reservationRequired"];
const numberFields = ["distance", "duration", "elevation", "costPerNight", "baseFee"];
const integerFields = ["numberOfDays", "numberOfNights"];
const arrayFields = ["features", "bestSeason", "amenities", "facilities", "waypoints"];

export function serializeAlterationValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Parse legacy string payloads into bounded values. No arbitrary database columns. */
export function parseAlterationValue(type: ListingType, field: string, raw: unknown) {
  if (field === "location") return parseLocationValue(raw);
  const allowedType = type === "camping_site" ? "campingSite" : type;
  if (!isAllowedAlterationField(field, allowedType)) throw new Error("Field is not allowed");
  if (typeof raw !== "string" || raw.length > 20000) throw new Error("Invalid alteration value");
  if (Object.hasOwn(enumValues, field)) {
    if (!enumValues[field].includes(raw)) throw new Error("Invalid option");
    return raw;
  }
  if (booleanFields.includes(field)) {
    if (raw !== "true" && raw !== "false") throw new Error("Expected true or false");
    return raw === "true";
  }
  if (numberFields.includes(field) || integerFields.includes(field)) {
    if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) {
      throw new Error("Expected a non-negative number");
    }
    if (
      integerFields.includes(field) &&
      (!Number.isSafeInteger(Number(raw)) || Number(raw) > 3650)
    ) {
      throw new Error("Expected a bounded whole number");
    }
    if (Number(raw) > 10000000) throw new Error("Number exceeds allowed range");
    return integerFields.includes(field) ? Number(raw) : raw;
  }
  if (arrayFields.includes(field)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("Expected a JSON array");
    }
    if (!Array.isArray(parsed) || parsed.length > 500) throw new Error("Invalid array");
    if (field === "waypoints") {
      if (
        !parsed.every(
          (point) =>
            point &&
            typeof point === "object" &&
            Object.keys(point).every((key) => ["lat", "lng", "label"].includes(key)) &&
            typeof point.lat === "number" &&
            Number.isFinite(point.lat) &&
            Math.abs(point.lat) <= 90 &&
            typeof point.lng === "number" &&
            Number.isFinite(point.lng) &&
            Math.abs(point.lng) <= 180 &&
            (point.label === undefined ||
              (typeof point.label === "string" && point.label.length <= 300))
        )
      ) {
        throw new Error("Invalid waypoint");
      }
    } else if (!parsed.every((item) => typeof item === "string" && item.length <= 300)) {
      throw new Error("Expected an array of strings");
    }
    return parsed as unknown[];
  }
  if (field === "councilId") {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(raw))
      throw new Error("Invalid council ID");
    return raw;
  }
  if (field === "name" && (!raw.trim() || raw.length > 300)) throw new Error("Invalid name");
  return raw;
}

export function isJsonAlterationField(field: string): boolean {
  return arrayFields.includes(field);
}
