/** Turns queued rows into what the moderation preview shows. Pure, so it can be tested. */

type Row = Record<string, unknown>;

export interface Fact {
  label: string;
  value: string | null;
}

export interface Pin {
  latitude: number;
  longitude: number;
}

export function formatOption(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function yesNo(value: unknown): string | null {
  return typeof value === "boolean" ? (value ? "Yes" : "No") : null;
}

function measure(value: unknown, unit: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return `${Number(value)} ${unit ?? ""}`.trim();
}

function money(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return `$${Number(value).toFixed(2)}`;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Lists are stored as arrays of names, or as `{ key: boolean }` maps for amenities. */
export function toList(value: unknown, labels: Record<string, string> = {}): string[] {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return value ? [value] : [];
    }
  }
  const keys = Array.isArray(parsed)
    ? parsed.filter((entry): entry is string => typeof entry === "string")
    : parsed && typeof parsed === "object"
      ? Object.entries(parsed)
          .filter(([, on]) => on === true)
          .map(([key]) => key)
      : [];
  return keys.map((key) => labels[key] ?? key);
}

export function listingFacts(
  type: string,
  listing: Row,
  councilNames: Record<string, string> = {}
): Fact[] {
  const council = { label: "Council", value: councilNames[listing.councilId as string] ?? null };
  if (type === "camping_site") {
    const season = [listing.operatingSeasonStart, listing.operatingSeasonEnd]
      .map(text)
      .filter(Boolean)
      .join(" to ");
    return [
      { label: "Site type", value: formatOption(listing.siteType) },
      { label: "Capacity", value: text(listing.capacity) },
      { label: "Cost per night", value: money(listing.costPerNight) },
      { label: "Base fee", value: money(listing.baseFee) },
      { label: "Season", value: season || null },
      { label: "Pets", value: formatOption(listing.petPolicy) },
      { label: "Fires", value: formatOption(listing.firePolicy) },
      { label: "Reservation required", value: yesNo(listing.reservationRequired) },
      { label: "Reservation info", value: text(listing.reservationInfo) },
      council,
    ];
  }
  const trail: Fact[] = [
    { label: "Difficulty", value: formatOption(listing.difficulty) },
    { label: "Distance", value: measure(listing.distance, listing.distanceUnit) },
    { label: "Duration", value: measure(listing.duration, listing.durationUnit) },
    { label: "Elevation gain", value: measure(listing.elevation, listing.elevationUnit) },
    { label: "Trail type", value: formatOption(listing.trailType) },
    { label: "Dog friendly", value: yesNo(listing.dogFriendly) },
    { label: "Water sources", value: yesNo(listing.waterSources) },
    { label: "Permits", value: text(listing.permitsRequired) },
    { label: "Parking", value: text(listing.parkingInfo) },
    { label: "Best season", value: toList(listing.bestSeason).join(", ") || null },
    council,
  ];
  if (type !== "backpacking") return trail;
  return [
    { label: "Days", value: text(String(listing.numberOfDays ?? "")) },
    { label: "Nights", value: text(String(listing.numberOfNights ?? "")) },
    { label: "Camping style", value: formatOption(listing.campingStyle) },
    ...trail,
    { label: "Water availability", value: text(listing.waterAvailability) },
    { label: "Resupply points", value: toList(listing.resupplyPoints).join(", ") || null },
  ];
}

export function listingChips(type: string, listing: Row, labels: Record<string, string> = {}) {
  const groups =
    type === "camping_site"
      ? [
          { title: "Amenities", items: toList(listing.amenities, labels) },
          { title: "Facilities", items: toList(listing.facilities, labels) },
        ]
      : [{ title: "Features", items: toList(listing.features) }];
  return groups.filter((group) => group.items.length > 0);
}

/** Short list of gaps worth a look before approving. */
export function listingGaps(facts: Fact[], listing: Row, photoCount: number, pin: Pin | null) {
  const gaps: string[] = [];
  if (!text(listing.description)) gaps.push("description");
  if (photoCount === 0) gaps.push("photos");
  if (!pin) gaps.push("map pin");
  return gaps.concat(
    facts.filter((fact) => fact.value === null).map((fact) => fact.label.toLowerCase())
  );
}

export function toPin(value: unknown): Pin | null {
  const location = value as { latitude?: unknown; longitude?: unknown } | null | undefined;
  return typeof location?.latitude === "number" && typeof location.longitude === "number"
    ? { latitude: location.latitude, longitude: location.longitude }
    : null;
}

/** Old location values are `{ addressId, location }` snapshots; new ones are bare locations. */
export function parseLocation(value: string | null | undefined): Row | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return null;
    return "location" in parsed ? parsed.location : parsed;
  } catch {
    return null;
  }
}

export function formatAddress(location: Row | null): string | null {
  if (!location) return null;
  return (
    [location.address, location.city, location.state, location.postalCode, location.country]
      .filter(Boolean)
      .join(", ") || null
  );
}

export function milesBetween(a: Pin, b: Pin): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

const LIST_FIELDS = ["features", "bestSeason", "amenities", "facilities"];

export function isListField(field: string): boolean {
  return LIST_FIELDS.includes(field);
}

export function listDiff(before: string[], after: string[]) {
  return {
    kept: after.filter((item) => before.includes(item)),
    added: after.filter((item) => !before.includes(item)),
    removed: before.filter((item) => !after.includes(item)),
  };
}

export function fieldLabel(field: string): string {
  const words = field.replace(/Id$/, "").replace(/[A-Z]/g, (letter) => " " + letter.toLowerCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const OPTION_FIELDS = [
  "difficulty",
  "trailType",
  "petPolicy",
  "firePolicy",
  "siteType",
  "campingStyle",
];

export function formatFieldValue(
  field: string,
  value: string | null | undefined,
  councilNames: Record<string, string> = {}
): string {
  if (value === null || value === undefined || value === "") return "Not set";
  if (field === "councilId") return councilNames[value] ?? value;
  if (OPTION_FIELDS.includes(field)) return formatOption(value) ?? value;
  if (value === "true") return "Yes";
  if (value === "false") return "No";
  return value;
}
