import { describe, expect, it } from "vitest";
import { programGuidance } from "./program-levels";

const OLDER = "Scouts BSA, Venturing and Sea Scouts";
const ALL = "All levels, including Cub Scouts";

describe("programGuidance", () => {
  it("never offers backpacking to Cub Scouts", () => {
    expect(programGuidance("backpacking", { cubCampingApproved: true }).who).toBe(OLDER);
  });

  it("offers camping to Cub Scouts only at approved sites", () => {
    expect(programGuidance("camping_site").who).toBe(OLDER);
    expect(programGuidance("camping_site", { cubCampingApproved: false }).who).toBe(OLDER);
    expect(programGuidance("camping_site", { cubCampingApproved: true }).who).toBe(ALL);
  });

  it("offers day hikes to every level but not multi-day hikes", () => {
    expect(programGuidance("hike", { duration: "3", durationUnit: "hours" }).who).toBe(ALL);
    expect(programGuidance("hike", { duration: "90", durationUnit: "minutes" }).who).toBe(ALL);
    expect(programGuidance("hike", { duration: "48", durationUnit: "hours" }).who).toBe(OLDER);
    expect(programGuidance("hike", { duration: "2880", durationUnit: "minutes" }).who).toBe(OLDER);
  });
});
