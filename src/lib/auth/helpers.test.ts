import { describe, it, expect, vi } from "vitest";

vi.mock("$lib/db/schemas", () => ({ VALID_STATUSES: ["pending", "approved", "rejected"] }));

import { canViewEntity } from "./helpers";

const pending = { status: "pending", createdBy: "owner" };
const user = (id: string, role = "member") => ({ id, role }) as App.Locals["user"];

describe("canViewEntity", () => {
  it("shows pending entries only to the submitter and admins", () => {
    expect(canViewEntity(user("owner"), pending)).toBe(true);
    expect(canViewEntity(user("other", "admin"), pending)).toBe(true);
    expect(canViewEntity(user("other"), pending)).toBe(false);
    expect(canViewEntity(null, pending)).toBe(false);
    expect(canViewEntity(null, { status: "pending", createdBy: null })).toBe(false);
  });

  it("shows approved entries to everyone", () => {
    expect(canViewEntity(null, { status: "approved", createdBy: "owner" })).toBe(true);
  });
});
