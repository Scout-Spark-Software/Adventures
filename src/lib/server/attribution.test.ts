// Runs the attribution query against an in-memory Postgres (PGlite). No DATABASE_URL or network.
import { beforeAll, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({}) as { pg: import("@electric-sql/pglite").PGlite });

vi.mock("$lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("$lib/db/schemas");
  holder.pg = new PGlite();
  return { db: drizzle(holder.pg, { schema }) };
});
vi.mock("$lib/server/workos", () => ({
  workosAuth: { getUser: async () => ({ firstName: "Sam", lastName: "Rivera" }) },
}));

import { getAttribution } from "./attribution";

const hidden = { displayName: null, unitLabel: null };

beforeAll(async () => {
  await holder.pg.exec(`
    CREATE TABLE councils (id uuid PRIMARY KEY, name text);
    CREATE TABLE user_profiles (
      user_id text PRIMARY KEY, council_id uuid, unit_type text, unit_number text,
      share_unit_publicly boolean NOT NULL DEFAULT false,
      show_unit_info boolean NOT NULL DEFAULT true
    );
    INSERT INTO user_profiles (user_id, unit_type, unit_number) VALUES ('before', 'Troop', '42');
    INSERT INTO user_profiles (user_id, unit_type, unit_number, share_unit_publicly)
      VALUES ('opted-in', 'Troop', '42', true);
  `);
}, 60_000);

describe("getAttribution", () => {
  it("hides a member with no profile", async () => {
    expect(await getAttribution("nobody")).toEqual(hidden);
  });

  it("hides a member who only had the old setting on", async () => {
    expect(await getAttribution("before")).toEqual(hidden);
  });

  it("shows a member who opted in", async () => {
    expect(await getAttribution("opted-in")).toEqual({
      displayName: "Sam R.",
      unitLabel: "Troop 42",
    });
  });
});
