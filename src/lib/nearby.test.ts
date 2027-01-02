import { describe, expect, it } from "vitest";
import { milesBetween, rankPlaces, towns, type Place } from "./nearby";

const place = (name: string, extra: Partial<Place> = {}): Place => ({
  kind: "hike",
  slug: name,
  name,
  city: null,
  state: "CA",
  latitude: null,
  longitude: null,
  ...extra,
});

const sacramento = { latitude: 38.58, longitude: -121.49 };
const places = [
  place("unmapped"),
  place("reno", { state: "NV", city: "Reno", latitude: 39.53, longitude: -119.81 }),
  place("folsom", { kind: "camping", city: "Folsom", latitude: 38.68, longitude: -121.18 }),
];

describe("nearby", () => {
  it("measures distance in miles", () => {
    const miles = milesBetween(sacramento, { latitude: 39.53, longitude: -119.81 });
    expect(miles).toBeGreaterThan(105);
    expect(miles).toBeLessThan(120);
  });

  it("puts the nearest first and unmapped places last", () => {
    const names = rankPlaces(places, { origin: sacramento }).map((p) => p.name);
    expect(names).toEqual(["folsom", "reno", "unmapped"]);
  });

  it("filters by state and kind", () => {
    expect(rankPlaces(places, { state: "NV" }).map((p) => p.name)).toEqual(["reno"]);
    expect(rankPlaces(places, { kind: "camping" }).map((p) => p.name)).toEqual(["folsom"]);
  });

  it("offers each mapped town as a starting point", () => {
    expect(towns(places).map((t) => t.label)).toEqual(["Folsom, CA", "Reno, NV"]);
  });
});
