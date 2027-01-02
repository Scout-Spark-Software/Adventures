// Runs the admin location save against an in-memory Postgres (PGlite).
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({}) as { pg: import("@electric-sql/pglite").PGlite });

vi.mock("$lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  holder.pg = new PGlite();
  const db = drizzle(holder.pg);
  // PGlite has no batch(). Neon runs a batch as one transaction, so do the same on its one
  // connection, where row locks then last until the commit.
  const batch = async (queries: PromiseLike<unknown>[]) => {
    await holder.pg.exec("BEGIN");
    try {
      const results = [];
      for (const query of queries) results.push(await query);
      await holder.pg.exec("COMMIT");
      return results;
    } catch (error) {
      await holder.pg.exec("ROLLBACK");
      throw error;
    }
  };
  return { db: Object.assign(db, { batch }) };
});

import { backpacking, campingSites, hikes } from "$lib/db/schemas";
import { saveListingLocation } from "./save-location";

const tables = [
  ["hikes", hikes],
  ["camping_sites", campingSites],
  ["backpacking", backpacking],
] as const;

beforeAll(async () => {
  await holder.pg.exec(`
    CREATE TABLE addresses (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), address text, city text, state text,
      country text, postal_code text, latitude double precision, longitude double precision,
      search_vector tsvector, created_at timestamp DEFAULT now() NOT NULL,
      updated_at timestamp DEFAULT now() NOT NULL
    );
    ${tables
      .map(
        ([name]) =>
          `CREATE TABLE ${name} (
             id uuid PRIMARY KEY, address_id uuid, updated_at timestamp,
             cub_camping_approved boolean DEFAULT false NOT NULL
           );`
      )
      .join("\n")}
  `);
}, 60_000);

const OLD = "00000000-0000-4000-8000-000000000001";
const MOVED = "00000000-0000-4000-8000-000000000002";
const LISTING = "00000000-0000-4000-8000-000000000003";

const cities = async () =>
  (await holder.pg.query<{ city: string }>("SELECT city FROM addresses ORDER BY city")).rows.map(
    (row) => row.city
  );

describe.each(tables)("saving a location for %s", (name, table) => {
  const addressOf = async () =>
    (await holder.pg.query<{ address_id: string }>(`SELECT address_id FROM ${name}`)).rows[0]
      .address_id;

  beforeEach(async () => {
    await holder.pg.exec(`
      TRUNCATE addresses, ${name};
      INSERT INTO addresses (id, city) VALUES ('${OLD}', 'old'), ('${MOVED}', 'moved');
      INSERT INTO ${name} VALUES ('${LISTING}', '${OLD}', NULL, true);
    `);
  });

  it("moves the listing to a new address, leaving the old one for others sharing it", async () => {
    expect(await saveListingLocation(table, LISTING, OLD, { city: "new" })).toBe(true);
    expect(await cities()).toEqual(["moved", "new", "old"]);
    expect([OLD, MOVED]).not.toContain(await addressOf());
  });

  it("changes nothing if the listing was moved to another address meanwhile", async () => {
    await holder.pg.exec(`UPDATE ${name} SET address_id = '${MOVED}'`);
    expect(await saveListingLocation(table, LISTING, OLD, { city: "new" })).toBe(false);
    expect(await cities()).toEqual(["moved", "old"]);
    expect(await addressOf()).toBe(MOVED);
  });

  it("gives a listing without an address a new one", async () => {
    await holder.pg.exec(`UPDATE ${name} SET address_id = NULL`);
    expect(await saveListingLocation(table, LISTING, null, { city: "new" })).toBe(true);
    expect(await cities()).toEqual(["moved", "new", "old"]);
    expect(await addressOf()).not.toBeNull();
  });

  it("leaves no stray address if one was added meanwhile", async () => {
    expect(await saveListingLocation(table, LISTING, null, { city: "new" })).toBe(false);
    expect(await cities()).toEqual(["moved", "old"]);
  });

  it.runIf(name === "camping_sites")("drops Cub approval only when the move saves", async () => {
    const approved = async () =>
      (await holder.pg.query<{ ok: boolean }>(`SELECT cub_camping_approved AS ok FROM ${name}`))
        .rows[0].ok;
    await saveListingLocation(table, LISTING, MOVED, { city: "new" });
    expect(await approved()).toBe(true);
    await saveListingLocation(table, LISTING, OLD, { city: "new" });
    expect(await approved()).toBe(false);
  });
});
