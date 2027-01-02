import { SITE_TYPE_LABELS, TRAIL_TYPE_LABELS, CAMPING_STYLE_LABELS } from "$lib/db/schemas/enums";
import type { ListingKind } from "$lib/program-levels";

export interface Fact {
  label: string;
  value: string;
}

const PET_POLICY: Record<string, string> = {
  allowed: "Pets allowed",
  not_allowed: "No pets",
  restricted: "Pets restricted",
};

const FIRE_POLICY: Record<string, string> = {
  allowed: "Fires allowed",
  not_allowed: "No fires",
  fire_pits_only: "Fire pits only",
  seasonal: "Seasonal fire rules",
};

const humanize = (key: string) => {
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
};

/** Amenities and facilities are stored as `{ water: true }` or as a list of names. */
function names(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .filter((v) => typeof v === "string")
      .map(humanize)
      .join(", ");
  }
  if (value && typeof value === "object") {
    return Object.entries(value)
      .filter(([, on]) => on === true)
      .map(([key]) => humanize(key))
      .join(", ");
  }
  return "";
}

const measure = (amount: unknown, unit: unknown) =>
  amount ? `${Number(amount)} ${unit ?? ""}`.trim() : "";

export function tripSheetFacts(kind: ListingKind, listing: Record<string, any>): Fact[] {
  const rows: [string, string | null | undefined][] =
    kind === "camping_site"
      ? [
          ["Site type", SITE_TYPE_LABELS[listing.siteType]],
          ["Capacity", listing.capacity],
          ["Cost per night", listing.costPerNight ? `$${listing.costPerNight}` : ""],
          ["Base fee", listing.baseFee ? `$${listing.baseFee}` : ""],
          [
            "Season",
            [listing.operatingSeasonStart, listing.operatingSeasonEnd].filter(Boolean).join(" to "),
          ],
          ["Reservation required", listing.reservationRequired ? "Yes" : "Not listed as required"],
          ["Reservations", listing.reservationInfo],
          ["Fires", FIRE_POLICY[listing.firePolicy]],
          ["Pets", PET_POLICY[listing.petPolicy]],
          ["Amenities", names(listing.amenities)],
          ["Facilities", names(listing.facilities)],
        ]
      : [
          ["Distance", measure(listing.distance, listing.distanceUnit)],
          ["Elevation gain", measure(listing.elevation, listing.elevationUnit)],
          ["Difficulty", listing.difficulty ? humanize(listing.difficulty) : ""],
          ["Trail type", TRAIL_TYPE_LABELS[listing.trailType]],
          kind === "backpacking"
            ? ["Length", measure(listing.numberOfDays, "days")]
            : ["Time", measure(listing.duration, listing.durationUnit)],
          ["Camping style", CAMPING_STYLE_LABELS[listing.campingStyle]],
          [
            "Water on the route",
            // Backpacking's form records water only as notes, so don't contradict them.
            listing.waterSources
              ? "Yes"
              : listing.waterAvailability
                ? ""
                : "Not listed, so carry all water",
          ],
          ["Water notes", listing.waterAvailability],
          ["Permits", listing.permitsRequired],
          ["Parking", listing.parkingInfo],
        ];

  return rows.flatMap(([label, value]) => (value ? [{ label, value: String(value) }] : []));
}
