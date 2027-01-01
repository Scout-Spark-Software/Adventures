import { db } from "$lib/db";
import { hikes, campingSites, backpacking } from "$lib/db/schemas";
import { eq } from "drizzle-orm";

export type ListingType = "hike" | "camping_site" | "backpacking";

/** The owner and moderation status of a listing, for access checks. */
export async function findListingAccess(type: ListingType, id: string) {
  const columns = { createdBy: true, status: true } as const;
  if (type === "hike") {
    return db.query.hikes.findFirst({ columns, where: eq(hikes.id, id) });
  }
  if (type === "camping_site") {
    return db.query.campingSites.findFirst({ columns, where: eq(campingSites.id, id) });
  }
  return db.query.backpacking.findFirst({ columns, where: eq(backpacking.id, id) });
}
