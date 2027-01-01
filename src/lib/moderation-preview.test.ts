import { describe, expect, it } from "vitest";
import {
  formatFieldValue,
  listDiff,
  listingChips,
  listingFacts,
  listingGaps,
  milesBetween,
  parseLocation,
  toList,
} from "./moderation-preview";

describe("moderation preview", () => {
  it("reads amenity maps and feature arrays, including stored JSON strings", () => {
    expect(toList({ water: true, wifi: false }, { water: "Drinking water" })).toEqual([
      "Drinking water",
    ]);
    expect(toList('["Creek","Overlook"]')).toEqual(["Creek", "Overlook"]);
    expect(toList(null)).toEqual([]);
    expect(listingChips("camping_site", { amenities: { water: true }, facilities: {} })).toEqual([
      { title: "Amenities", items: ["water"] },
    ]);
  });

  it("shows every field and reports the gaps", () => {
    const listing = { description: "A loop", distance: "4.60", distanceUnit: "miles" };
    const facts = listingFacts("hike", listing);
    expect(facts.find((f) => f.label === "Distance")?.value).toBe("4.6 miles");
    expect(facts.find((f) => f.label === "Parking")?.value).toBeNull();
    const gaps = listingGaps(facts, listing, 0, null);
    expect(gaps).toEqual(expect.arrayContaining(["photos", "map pin", "parking"]));
    expect(gaps).not.toContain("description");
  });

  it("unwraps location snapshots and measures the move", () => {
    const old = parseLocation('{"addressId":"a","location":{"latitude":36.2,"longitude":-81.6}}');
    expect(old).toEqual({ latitude: 36.2, longitude: -81.6 });
    expect(
      milesBetween({ latitude: 36, longitude: -81 }, { latitude: 37, longitude: -81 })
    ).toBeCloseTo(69.1, 0);
    expect(parseLocation("not json")).toBeNull();
  });

  it("diffs lists and formats single values", () => {
    expect(listDiff(["a", "b"], ["b", "c"])).toEqual({
      kept: ["b"],
      added: ["c"],
      removed: ["a"],
    });
    expect(formatFieldValue("trailType", "out_and_back")).toBe("Out and back");
    expect(formatFieldValue("councilId", "x", { x: "Daniel Boone" })).toBe("Daniel Boone");
    expect(formatFieldValue("name", null)).toBe("Not set");
  });
});
