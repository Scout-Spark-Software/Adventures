import { describe, expect, it } from "vitest";
import { tripSheetFacts } from "./trip-sheet";

const value = (facts: ReturnType<typeof tripSheetFacts>, label: string) =>
  facts.find((f) => f.label === label)?.value;

describe("tripSheetFacts", () => {
  it("leaves out empty fields", () => {
    const facts = tripSheetFacts("hike", { distance: "4.50", distanceUnit: "miles" });
    expect(value(facts, "Distance")).toBe("4.5 miles");
    expect(value(facts, "Permits")).toBeUndefined();
    expect(value(facts, "Time")).toBeUndefined();
  });

  it("lists only the amenities a site has", () => {
    const facts = tripSheetFacts("camping_site", {
      amenities: { water: true, showers: false, firePits: true },
      firePolicy: "fire_pits_only",
    });
    expect(value(facts, "Amenities")).toBe("Water, Fire pits");
    expect(value(facts, "Fires")).toBe("Fire pits only");
  });
});
