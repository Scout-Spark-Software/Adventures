// Runs the moderation SQL against an in-memory Postgres (PGlite). No DATABASE_URL or network.
// Tables are built from the Drizzle definitions, so this does not prove the live schema matches.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq, getTableColumns, getTableName } from "drizzle-orm";

const holder = vi.hoisted(() => ({}) as { pg: import("@electric-sql/pglite").PGlite });

vi.mock("$lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("$lib/db/schemas");
  holder.pg = new PGlite();
  return { db: drizzle(holder.pg, { schema }) };
});
vi.mock("$lib/server/slug", () => ({
  generateUniqueSlug: async (name: string) => name.toLowerCase().replaceAll(" ", "-"),
}));

import { db } from "$lib/db";
import * as schema from "$lib/db/schemas";
import * as enums from "$lib/db/schemas/enums";
import { isAllowedAlterationField } from "$lib/allowed-fields";
import { serializeAlterationValue, type ListingType } from "./alteration-values";
import { getLocationSnapshot, reviewAlteration, reviewListing } from "./review-moderation";

const tables = {
  hike: schema.hikes,
  camping_site: schema.campingSites,
  backpacking: schema.backpacking,
} as const;
const targetKey = {
  hike: "hikeId",
  camping_site: "campingSiteId",
  backpacking: "backpackingId",
} as const;

beforeAll(async () => {
  for (const value of Object.values(enums)) {
    if (typeof value === "function" && "enumName" in value) {
      const options = value.enumValues.map((v) => `'${v}'`).join(",");
      await holder.pg.exec(`CREATE TYPE ${value.enumName} AS ENUM (${options})`);
    }
  }
  for (const table of [
    schema.addresses,
    schema.hikes,
    schema.campingSites,
    schema.backpacking,
    schema.alterations,
    schema.moderationQueue,
    schema.councils,
  ]) {
    const columns = Object.values(getTableColumns(table)).map((column) => {
      let sql = `"${column.name}" ${column.getSQLType()}`;
      if (column.name === "id") sql += " PRIMARY KEY DEFAULT gen_random_uuid()";
      if (column.getSQLType() === "timestamp") sql += " DEFAULT now()";
      if (column.name === "status") sql += " DEFAULT 'pending'";
      if (typeof column.default === "boolean") sql += ` DEFAULT ${column.default}`;
      if (column.notNull) sql += " NOT NULL";
      return sql;
    });
    await holder.pg.exec(`CREATE TABLE ${getTableName(table)} (${columns.join(",")})`);
  }
  await holder.pg.exec(
    `INSERT INTO councils (id, name, council_number) VALUES ('${samples.councilId}', 'Test', 1)`
  );
}, 60_000);

let counter = 0;
async function makeListing(type: ListingType, values: Record<string, unknown> = {}) {
  const required =
    type === "camping_site"
      ? { petPolicy: "allowed", firePolicy: "allowed", siteType: "public" }
      : {};
  const [row] = await db
    .insert(tables[type])
    .values({
      name: "Test",
      slug: `test-${counter++}`,
      createdBy: "member",
      status: "approved",
      ...required,
      ...values,
    } as never)
    .returning();
  return row as Record<string, unknown> & { id: string; updatedAt: Date };
}

async function queue(entityType: ListingType | "alteration", entityId: string) {
  await db.insert(schema.moderationQueue).values({ entityType, entityId });
}
async function queueStatus(entityId: string) {
  const row = await db.query.moderationQueue.findFirst({
    where: eq(schema.moderationQueue.entityId, entityId),
  });
  return row?.status;
}
async function read(type: ListingType, id: string) {
  const [row] = await db.select().from(tables[type]).where(eq(tables[type].id, id));
  return row as Record<string, unknown>;
}
async function propose(
  type: ListingType,
  id: string,
  fieldName: string,
  oldValue: string | null,
  newValue: string
) {
  const [row] = await db
    .insert(schema.alterations)
    .values({ [targetKey[type]]: id, fieldName, oldValue, newValue, submittedBy: "member" })
    .returning();
  await queue("alteration", row.id);
  return row.id;
}

describe.each(["hike", "camping_site", "backpacking"] as const)("%s submissions", (type) => {
  it("approves once, then refuses a second review", async () => {
    const listing = await makeListing(type, { status: "pending" });
    await queue(type, listing.id);
    const version = listing.updatedAt.toISOString();
    await reviewListing(type, listing.id, "approved", "admin", version);
    expect((await read(type, listing.id)).status).toBe("approved");
    expect(await queueStatus(listing.id)).toBe("approved");
    await expect(
      reviewListing(type, listing.id, "rejected", "admin", version)
    ).rejects.toMatchObject({ status: 409 });
  });

  it("refuses a listing that changed after the queue was loaded", async () => {
    const listing = await makeListing(type, { status: "pending" });
    await queue(type, listing.id);
    const stale = new Date(listing.updatedAt.getTime() - 1000).toISOString();
    await expect(reviewListing(type, listing.id, "approved", "admin", stale)).rejects.toMatchObject(
      { status: 409 }
    );
    expect((await read(type, listing.id)).status).toBe("pending");
    expect(await queueStatus(listing.id)).toBe("pending");
  });
});

// Every field a member can propose must map to a real column.
const samples: Record<string, string> = {
  name: "New Name",
  councilId: "11111111-1111-4111-8111-111111111111",
  difficulty: "hard",
  distance: "4.5",
  distanceUnit: "kilometers",
  duration: "2",
  durationUnit: "minutes",
  elevation: "300",
  elevationUnit: "meters",
  trailType: "loop",
  features: '["waterfall"]',
  bestSeason: '["fall"]',
  waterSources: "true",
  dogFriendly: "true",
  amenities: '["water"]',
  facilities: '["toilets"]',
  costPerNight: "12",
  baseFee: "5",
  petPolicy: "restricted",
  firePolicy: "seasonal",
  siteType: "private",
  reservationRequired: "true",
  numberOfDays: "3",
  numberOfNights: "2",
  campingStyle: "dispersed",
  waypoints: '[{"lat":40,"lng":-120}]',
};

describe.each(["hike", "camping_site", "backpacking"] as const)("%s alterations", (type) => {
  const allowedType = type === "camping_site" ? "campingSite" : type;
  const fields = Object.keys(getTableColumns(tables[type])).filter((field) =>
    isAllowedAlterationField(field, allowedType)
  );

  it.each(fields)("applies %s", async (field) => {
    const listing = await makeListing(type);
    const current = serializeAlterationValue((await read(type, listing.id))[field]);
    const id = await propose(type, listing.id, field, current, samples[field] ?? "Updated text");
    await reviewAlteration(id, "approved", "admin");
    expect(await queueStatus(id)).toBe("approved");
    expect(serializeAlterationValue((await read(type, listing.id))[field])).not.toBe(current);
  });

  it("refuses a council that does not exist but still lets it be rejected", async () => {
    const listing = await makeListing(type);
    const missing = "22222222-2222-4222-8222-222222222222";
    const id = await propose(type, listing.id, "councilId", null, missing);
    await expect(reviewAlteration(id, "approved", "admin")).rejects.toMatchObject({ status: 400 });
    expect(await queueStatus(id)).toBe("pending");
    await reviewAlteration(id, "rejected", "admin");
    expect(await queueStatus(id)).toBe("rejected");
  });

  it("refuses a stale proposal but still lets it be rejected", async () => {
    const listing = await makeListing(type);
    const id = await propose(type, listing.id, "name", "Something else", "New Name");
    await expect(reviewAlteration(id, "approved", "admin")).rejects.toMatchObject({ status: 409 });
    expect(await queueStatus(id)).toBe("pending");
    await reviewAlteration(id, "rejected", "admin");
    expect(await queueStatus(id)).toBe("rejected");
  });

  it("moves a location to a new address and leaves a shared one alone", async () => {
    const [address] = await db
      .insert(schema.addresses)
      .values({ city: "Old Town", state: "CA", latitude: 40.1, longitude: -120.2 })
      .returning();
    const approval = type === "camping_site" ? { cubCampingApproved: true } : {};
    const listing = await makeListing(type, { addressId: address.id, ...approval });
    const neighbor = await makeListing(type, { addressId: address.id });
    const snapshot = JSON.stringify(await getLocationSnapshot(address.id));
    const proposed = JSON.stringify({ city: "New Town", state: "OR" });
    const id = await propose(type, listing.id, "location", snapshot, proposed);
    await reviewAlteration(id, "approved", "admin");

    const moved = await read(type, listing.id);
    expect(moved.addressId).not.toBe(address.id);
    expect((await read(type, neighbor.id)).addressId).toBe(address.id);
    expect((await getLocationSnapshot(moved.addressId as string)).location?.city).toBe("New Town");
    if (type === "camping_site") expect(moved.cubCampingApproved).toBe(false);
  });
});
