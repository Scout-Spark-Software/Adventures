/** Explicit shape for location proposals; an address ID is never client-writable. */
export interface LocationValue {
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface LocationSnapshot {
  addressId: string | null;
  location: LocationValue | null;
}

function textField(raw: unknown, max: number): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string" || raw.length > max) throw new Error("Invalid location text");
  return raw.trim() || null;
}

function coordinate(raw: unknown, bound: number): number | null {
  if (raw == null) return null;
  if (typeof raw !== "number" || !Number.isFinite(raw) || Math.abs(raw) > bound) {
    throw new Error("Invalid location coordinate");
  }
  return raw;
}

export function parseLocationValue(raw: unknown): LocationValue {
  if (typeof raw !== "string" || raw.length > 4000) throw new Error("Invalid location");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("Expected a location JSON object");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a location JSON object");
  }
  const object = value as Record<string, unknown>;
  const fields = ["address", "city", "state", "country", "postalCode", "latitude", "longitude"];
  if (Object.keys(object).some((key) => !fields.includes(key)))
    throw new Error("Unknown location field");
  const location = {
    address: textField(object.address, 300),
    city: textField(object.city, 150),
    state: textField(object.state, 150),
    country: textField(object.country, 150),
    postalCode: textField(object.postalCode, 40),
    latitude: coordinate(object.latitude, 90),
    longitude: coordinate(object.longitude, 180),
  };
  if (!location.city || !location.state) throw new Error("City and state are required");
  if ((location.latitude === null) !== (location.longitude === null)) {
    throw new Error("Latitude and longitude must be provided together");
  }
  return location;
}

/** Canonical snapshot uses stored values without normalizing legacy empty strings. */
export function makeLocationSnapshot(
  addressId: string | null,
  location: LocationValue | null
): LocationSnapshot {
  if ((addressId === null) !== (location === null)) throw new Error("Address is missing");
  return {
    addressId,
    location: location
      ? {
          address: location.address,
          city: location.city,
          state: location.state,
          country: location.country,
          postalCode: location.postalCode,
          latitude: location.latitude,
          longitude: location.longitude,
        }
      : null,
  };
}
