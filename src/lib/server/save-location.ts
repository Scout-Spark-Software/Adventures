import { and, eq, exists, isNull, notExists } from "drizzle-orm";
import { db } from "$lib/db";
import { addresses, backpacking, campingSites, hikes } from "$lib/db/schemas";

type Location = Omit<typeof addresses.$inferInsert, "id">;

/**
 * Saves an admin's location edit. `addressId` is the address the listing pointed to when it was
 * read. Returns false, changing nothing, if the listing has since been moved to another address
 * (a location suggestion approved meanwhile).
 *
 * The listing is written first, the order location approval locks rows in, and its new version
 * makes any open moderation review of it reload.
 *
 * A moved campsite loses its Cub Scout approval, which was given for the old place.
 */
export async function saveListingLocation(
  table: typeof hikes | typeof campingSites | typeof backpacking,
  listingId: string,
  addressId: string | null,
  location: Location
): Promise<boolean> {
  const unmoved = and(
    eq(table.id, listingId),
    addressId ? eq(table.addressId, addressId) : isNull(table.addressId)
  );

  const touched = {
    updatedAt: new Date(),
    ...(table === campingSites && { cubCampingApproved: false }),
  };

  if (addressId) {
    const [saved] = await db.batch([
      db.update(table).set(touched).where(unmoved).returning({ id: table.id }),
      db
        .update(addresses)
        .set(location)
        .where(
          and(
            eq(addresses.id, addressId),
            exists(db.select({ id: table.id }).from(table).where(unmoved))
          )
        ),
    ]);
    return saved.length > 0;
  }

  const id = crypto.randomUUID();
  const [, saved] = await db.batch([
    db.insert(addresses).values({ id, ...location }),
    db
      .update(table)
      .set({ ...touched, addressId: id })
      .where(unmoved)
      .returning({ id: table.id }),
    // Drops the address again if the listing did not take it.
    db
      .delete(addresses)
      .where(
        and(
          eq(addresses.id, id),
          notExists(db.select({ id: table.id }).from(table).where(eq(table.addressId, id)))
        )
      ),
  ]);
  return saved.length > 0;
}
