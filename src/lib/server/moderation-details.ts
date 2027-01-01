import { inArray } from "drizzle-orm";
import { db } from "$lib/db";
import {
  addresses,
  amenityTypes,
  backpacking,
  campingSites,
  councils,
  facilityTypes,
  files,
  hikes,
  userProfiles,
} from "$lib/db/schemas";
import { workosAuth } from "$lib/server/workos";
import { serializeAlterationValue, type ListingType } from "./alteration-values";
import { makeLocationSnapshot } from "./location-alteration";

/** What a reviewer needs to see about a queue item, beyond the queued row itself. */

type Row = Record<string, unknown>;

export interface QueueItem {
  entityType: string;
  entityId: string;
  entity: unknown;
  target: { id: string; entityType: ListingType } | null;
}

async function getSubmitter(userId: string, unit: string | null) {
  let name: string | null = null;
  try {
    const user = await workosAuth.getUser(userId);
    name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || null;
  } catch {
    // A deleted account or a WorkOS outage must not take the queue down.
  }
  return { name, unit };
}

async function getSubmitters(userIds: string[]) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map<string, { name: string | null; unit: string | null }>();
  const profiles = await db.query.userProfiles.findMany({
    where: inArray(userProfiles.userId, ids),
  });
  const units = new Map(
    profiles
      .filter((p) => p.showUnitInfo !== false && p.unitType)
      .map((p) => [p.userId, [p.unitType, p.unitNumber].filter(Boolean).join(" ")])
  );
  const entries = await Promise.all(
    ids.map(async (id) => [id, await getSubmitter(id, units.get(id) ?? null)] as const)
  );
  return new Map(entries);
}

async function getListings(type: ListingType, ids: string[]): Promise<Row[]> {
  if (!ids.length) return [];
  if (type === "hike") return db.query.hikes.findMany({ where: inArray(hikes.id, ids) });
  if (type === "camping_site")
    return db.query.campingSites.findMany({ where: inArray(campingSites.id, ids) });
  return db.query.backpacking.findMany({ where: inArray(backpacking.id, ids) });
}

/** True when approving would be refused because the listing moved on since the suggestion. */
function isStale(alteration: Row, listing: Row, address: Row | null): boolean {
  const oldValue = alteration.oldValue as string | null;
  if (alteration.fieldName === "location") {
    const addressId = listing.addressId as string | null;
    if (addressId && !address) return true;
    const snapshot = makeLocationSnapshot(addressId, address as never);
    return JSON.stringify(snapshot) !== oldValue;
  }
  const current = serializeAlterationValue(listing[alteration.fieldName as string]);
  return current !== oldValue && !(current === null && oldValue === "");
}

export async function addModerationDetails<T extends QueueItem>(items: T[]) {
  const targets = items.flatMap((item) => (item.target ? [item.target] : []));
  const targetRows = await Promise.all(
    (["hike", "camping_site", "backpacking"] as const).map(async (type) => {
      const ids = targets.filter((t) => t.entityType === type).map((t) => t.id);
      const rows = await getListings(type, ids);
      return rows.map((row) => [`${type}:${row.id}`, row] as const);
    })
  );
  const targetMap = new Map(targetRows.flat());

  // The listing each item is about: itself, or the listing a suggestion would change.
  const subjects = items.map((item) => {
    const entity = item.entity as Row | null;
    if (item.entityType !== "alteration") {
      return { type: item.entityType, id: item.entityId, listing: entity, alteration: null };
    }
    const target = item.target;
    return {
      type: target?.entityType ?? null,
      id: target?.id ?? null,
      listing: target ? (targetMap.get(`${target.entityType}:${target.id}`) ?? null) : null,
      alteration: entity,
    };
  });

  const ids = <V>(values: V[]) => [...new Set(values.filter(Boolean))] as NonNullable<V>[];
  const addressIds = ids(subjects.map((s) => s.listing?.addressId as string | null));
  const listingIds = ids(subjects.map((s) => s.id));
  const councilIds = ids(
    subjects.flatMap((s) => [
      s.listing?.councilId as string | null,
      ...(s.alteration?.fieldName === "councilId"
        ? [s.alteration.oldValue as string | null, s.alteration.newValue as string | null]
        : []),
    ])
  ).filter((id) => /^[a-f0-9-]{36}$/i.test(id));

  const [addressRows, fileRows, councilRows, amenityRows, facilityRows, submitters] =
    await Promise.all([
      addressIds.length
        ? db.query.addresses.findMany({
            columns: { searchVector: false },
            where: inArray(addresses.id, addressIds),
          })
        : [],
      listingIds.length
        ? db.query.files.findMany({
            columns: { uploadedBy: false },
            where: inArray(files.entityId, listingIds),
          })
        : [],
      councilIds.length
        ? db.query.councils.findMany({ where: inArray(councils.id, councilIds) })
        : [],
      db.select({ key: amenityTypes.key, name: amenityTypes.name }).from(amenityTypes),
      db.select({ key: facilityTypes.key, name: facilityTypes.name }).from(facilityTypes),
      getSubmitters(
        ids(
          subjects.map(
            (s) => (s.alteration?.submittedBy ?? s.listing?.createdBy) as string | undefined
          )
        )
      ),
    ]);

  const addressMap = new Map(addressRows.map((a) => [a.id, a]));
  const councilNames = Object.fromEntries(councilRows.map((c) => [c.id, c.name]));
  const labels = Object.fromEntries(
    [...amenityRows, ...facilityRows].map((row) => [row.key, row.name])
  );

  return items.map((item, index) => {
    const { type, id, listing, alteration } = subjects[index];
    const address = addressMap.get(listing?.addressId as string) ?? null;
    const userId = (alteration?.submittedBy ?? listing?.createdBy) as string | undefined;
    return {
      ...item,
      details: {
        listing,
        address,
        photos: fileRows
          .filter((file) => file.entityType === type && file.entityId === id)
          .sort(
            (a, b) =>
              Number(b.isBanner) - Number(a.isBanner) || Number(a.createdAt) - Number(b.createdAt)
          ),
        submitter: (userId && submitters.get(userId)) || { name: null, unit: null },
        councilNames,
        labels,
        stale: !!alteration && !!listing && isStale(alteration, listing, address as unknown as Row),
      },
    };
  });
}
