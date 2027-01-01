// Runs the queue GET handler against an in-memory Postgres (PGlite). No DATABASE_URL or network.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";

const holder = vi.hoisted(() => ({}) as { pg: import("@electric-sql/pglite").PGlite });

vi.mock("$lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("$lib/db/schemas");
  holder.pg = new PGlite();
  return { db: drizzle(holder.pg, { schema }) };
});
vi.mock("$lib/server/workos", () => ({
  workosAuth: {
    getUser: async (id: string) => {
      if (id === "gone") throw new Error("Failed to get user");
      return { firstName: "Sam", lastName: "Rivers", email: "sam@example.com" };
    },
  },
}));
vi.mock("$lib/auth/middleware", () => ({ requireModerator: () => ({ id: "admin" }) }));

import { db } from "$lib/db";
import * as schema from "$lib/db/schemas";
import * as enums from "$lib/db/schemas/enums";
import { GET } from "../../routes/api/moderation/+server";

beforeAll(async () => {
  for (const value of Object.values(enums)) {
    if (typeof value === "function" && "enumName" in value) {
      const options = value.enumValues.map((v) => `'${v}'`).join(",");
      await holder.pg.exec(`CREATE TYPE ${value.enumName} AS ENUM (${options})`);
    }
  }
  for (const table of [
    schema.addresses,
    schema.councils,
    schema.hikes,
    schema.campingSites,
    schema.backpacking,
    schema.alterations,
    schema.moderationQueue,
    schema.files,
    schema.userProfiles,
    schema.amenityTypes,
    schema.facilityTypes,
  ]) {
    const columns = Object.values(getTableColumns(table)).map((column) => {
      let sql = `"${column.name}" ${column.getSQLType()}`;
      if (column.name === "id") sql += " PRIMARY KEY DEFAULT gen_random_uuid()";
      if (column.getSQLType() === "timestamp") sql += " DEFAULT now()";
      if (column.name === "status") sql += " DEFAULT 'pending'";
      if (column.name === "featured") sql += " DEFAULT false";
      if (column.name === "is_banner") sql += " DEFAULT false";
      if (column.notNull) sql += " NOT NULL";
      return sql;
    });
    await holder.pg.exec(`CREATE TABLE ${getTableName(table)} (${columns.join(",")})`);
  }
}, 60_000);

describe("moderation queue details", () => {
  it("returns location, photos and submitter for new listings and suggested edits", async () => {
    const [address] = await db
      .insert(schema.addresses)
      .values({ city: "Boone", state: "NC", latitude: 36.2, longitude: -81.6 })
      .returning();
    const [hike] = await db
      .insert(schema.hikes)
      .values({ name: "New", slug: "new", createdBy: "sam", addressId: address.id })
      .returning();
    const [live] = await db
      .insert(schema.hikes)
      .values({
        name: "Live",
        slug: "live",
        createdBy: "gone",
        status: "approved",
        parkingInfo: "North lot",
      })
      .returning();
    await db.insert(schema.files).values(
      ["plain", "cover"].map((name) => ({
        entityType: "hike" as const,
        entityId: hike.id,
        fileType: "image" as const,
        fileUrl: `https://example.com/${name}.jpg`,
        fileName: name,
        uploadedBy: "sam",
        isBanner: name === "cover",
      }))
    );
    const edits = await db
      .insert(schema.alterations)
      .values(
        ["North lot", "South lot"].map((oldValue) => ({
          hikeId: live.id,
          fieldName: "parkingInfo",
          oldValue,
          newValue: "East lot",
          submittedBy: "gone",
        }))
      )
      .returning();
    await db
      .insert(schema.moderationQueue)
      .values([
        { entityType: "hike", entityId: hike.id },
        ...edits.map((edit) => ({ entityType: "alteration" as const, entityId: edit.id })),
      ]);

    const response = await GET({
      url: new URL("http://test/api/moderation?status=pending"),
    } as never);
    const queue = await response.json();
    const find = (id: string) => queue.find((item: { entityId: string }) => item.entityId === id);

    const created = find(hike.id).details;
    expect(created.address.city).toBe("Boone");
    expect(created.photos.map((p: { fileName: string }) => p.fileName)).toEqual(["cover", "plain"]);
    expect(created.photos[0]).not.toHaveProperty("uploadedBy");
    expect(created.submitter.name).toBe("Sam Rivers");

    const current = find(edits[0].id).details;
    expect(current.listing.name).toBe("Live");
    expect(current.submitter.name).toBeNull();
    expect(current.stale).toBe(false);
    expect(find(edits[1].id).details.stale).toBe(true);
  });
});
