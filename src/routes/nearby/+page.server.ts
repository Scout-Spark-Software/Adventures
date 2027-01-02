import type { PageServerLoad } from "./$types";
import { db } from "$lib/db";
import { addresses, backpacking, campingSites, hikes } from "$lib/db/schemas";
import { eq } from "drizzle-orm";
import type { NearbyKind, Place } from "$lib/nearby";

// Every approved place goes to the browser, so the visitor's location never has to leave it.
export const load: PageServerLoad = async () => {
  const list = async (
    kind: NearbyKind,
    table: typeof hikes | typeof campingSites | typeof backpacking
  ): Promise<Place[]> => {
    const rows = await db
      .select({
        slug: table.slug,
        name: table.name,
        city: addresses.city,
        state: addresses.state,
        latitude: addresses.latitude,
        longitude: addresses.longitude,
      })
      .from(table)
      .leftJoin(addresses, eq(table.addressId, addresses.id))
      .where(eq(table.status, "approved"));
    return rows.map((row) => ({ kind, ...row }));
  };

  const lists = await Promise.all([
    list("hike", hikes),
    list("camping", campingSites),
    list("backpacking", backpacking),
  ]);
  return { places: lists.flat() };
};
