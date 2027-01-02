// Runs the delete statement against an in-memory Postgres (PGlite) with the alteration foreign keys.
import { beforeAll, describe, expect, it, vi } from "vitest";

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

import { deleteListingRecords } from "./delete-listing";
import { lockListing } from "./listing-lock";

const types = [
  ["hike", "hikes", "hike_id"],
  ["camping_site", "camping_sites", "camping_site_id"],
  ["backpacking", "backpacking", "backpacking_id"],
] as const;

beforeAll(async () => {
  await holder.pg.exec(`
    CREATE TABLE hikes (id uuid PRIMARY KEY);
    CREATE TABLE camping_sites (id uuid PRIMARY KEY);
    CREATE TABLE backpacking (id uuid PRIMARY KEY);
    CREATE TABLE alterations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      hike_id uuid REFERENCES hikes(id),
      camping_site_id uuid REFERENCES camping_sites(id),
      backpacking_id uuid REFERENCES backpacking(id)
    );
    CREATE TABLE moderation_queue (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entity_type text, entity_id uuid
    );
    CREATE TABLE files (entity_type text, entity_id uuid, file_url text);
  `);
}, 60_000);

const count = async (table: string) =>
  (await holder.pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

describe.each(types)("deleting a %s", (type, table, column) => {
  it("removes its suggested edits and leaves other listings alone", async () => {
    const [doomed, kept] = [crypto.randomUUID(), crypto.randomUUID()];
    await holder.pg.exec("TRUNCATE alterations, moderation_queue, files");
    for (const id of [doomed, kept]) {
      await holder.pg.exec(`
        INSERT INTO ${table} VALUES ('${id}');
        WITH a AS (INSERT INTO alterations (${column}) VALUES ('${id}') RETURNING id)
        INSERT INTO moderation_queue (entity_type, entity_id) SELECT 'alteration', id FROM a;
        INSERT INTO moderation_queue (entity_type, entity_id) VALUES ('${type}', '${id}');
        INSERT INTO files VALUES ('${type}', '${id}', 'https://files.test/${id}.jpg');
      `);
    }

    expect(await deleteListingRecords(type, doomed)).toEqual([`https://files.test/${doomed}.jpg`]);

    expect(await count(table)).toBeGreaterThanOrEqual(1);
    expect(await count("alterations")).toBe(1);
    expect(await count("moderation_queue")).toBe(2);
    expect(await count("files")).toBe(1);
    expect((await holder.pg.query(`SELECT 1 FROM ${table} WHERE id = '${doomed}'`)).rows).toEqual(
      []
    );
  });
});

describe("listing lock", () => {
  it("runs on Postgres and lasts until the transaction ends", async () => {
    const id = crypto.randomUUID();
    const held = async () =>
      (await holder.pg.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory'")).rows.length;

    await holder.pg.exec("BEGIN");
    await lockListing(id);
    expect(await held()).toBe(1);
    await holder.pg.exec("COMMIT");
    expect(await held()).toBe(0);
  });

  it("is the same lock however the ID is capitalised", async () => {
    const id = crypto.randomUUID();
    await holder.pg.exec("BEGIN");
    await lockListing(id);
    await lockListing(id.toUpperCase());
    // Taking one lock twice leaves a single row.
    const { rows } = await holder.pg.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory'");
    await holder.pg.exec("COMMIT");
    expect(rows.length).toBe(1);
  });
});
