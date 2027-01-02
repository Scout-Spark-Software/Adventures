export type NearbyKind = "hike" | "camping" | "backpacking";

export interface Place {
  kind: NearbyKind;
  slug: string;
  name: string;
  city: string | null;
  state: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface Point {
  latitude: number;
  longitude: number;
}

export interface RankedPlace extends Place {
  miles: number | null;
}

export function milesBetween(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

/**
 * Nearest first when there is an origin, with places that have no coordinates last.
 * Without one, by name.
 */
export function rankPlaces(
  places: Place[],
  { origin, state, kind }: { origin?: Point | null; state?: string; kind?: NearbyKind | "" }
): RankedPlace[] {
  return places
    .filter((p) => (!state || p.state === state) && (!kind || p.kind === kind))
    .map((p) => ({
      ...p,
      miles:
        origin && p.latitude !== null && p.longitude !== null
          ? milesBetween(origin, { latitude: p.latitude, longitude: p.longitude })
          : null,
    }))
    .sort((a, b) => (a.miles ?? Infinity) - (b.miles ?? Infinity) || a.name.localeCompare(b.name));
}

export interface Town extends Point {
  label: string;
}

/** The towns that have a listing, as starting points for someone not sharing their location. */
export function towns(places: Place[]): Town[] {
  const found = new Map<string, Town>();
  for (const { city, state, latitude, longitude } of places) {
    if (!city || !state || latitude === null || longitude === null) continue;
    const label = `${city}, ${state}`;
    if (!found.has(label)) found.set(label, { label, latitude, longitude });
  }
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}
