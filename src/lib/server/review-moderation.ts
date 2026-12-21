import { error } from "@sveltejs/kit";
import { eq, sql } from "drizzle-orm";
import { db } from "$lib/db";
import { addresses, alterations, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { generateUniqueSlug } from "$lib/server/slug";
import {
  getAlterationTarget,
  isJsonAlterationField,
  parseAlterationValue,
  serializeAlterationValue,
  type ListingType,
  type ReviewStatus,
  type ReviewType,
} from "./alteration-values";

import { makeLocationSnapshot, parseLocationValue, type LocationSnapshot } from "./location-alteration";

export async function getLocationSnapshot(addressId: string | null): Promise<LocationSnapshot> {
  const address = addressId
    ? await db.query.addresses.findFirst({ where: eq(addresses.id, addressId) })
    : null;
  if (addressId && !address) throw error(409, "Listing address is missing");
  return makeLocationSnapshot(addressId, address ?? null);
}

const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;

export async function getReviewListing(type: ListingType, id: string) {
  if (type === "hike") return db.query.hikes.findFirst({ where: eq(hikes.id, id) });
  if (type === "camping_site") return db.query.campingSites.findFirst({ where: eq(campingSites.id, id) });
  return db.query.backpacking.findFirst({ where: eq(backpacking.id, id) });
}

function queueLock(type: ReviewType, id: string) {
  return sql`
    SELECT id FROM moderation_queue
    WHERE entity_type = ${type} AND entity_id = ${id} AND status = 'pending'
    ORDER BY id FOR UPDATE
  `;
}

/** Single PostgreSQL statement: a queue item is reviewed only if a pending entity changed.
 * Lock queue before entity and compare current values; no interactive transaction required.
 */
export async function reviewListing(type: ListingType, id: string, status: ReviewStatus, reviewer: string, expectedUpdatedAt: string) {
  const result = await db.execute(sql`
    WITH locked_queue AS MATERIALIZED (${queueLock(type, id)}),
    changed AS (
      UPDATE ${tables[type]} SET status = ${status}, updated_at = now()
      WHERE id = ${id} AND status = 'pending'
        AND date_trunc('milliseconds', updated_at) = (${expectedUpdatedAt}::timestamptz AT TIME ZONE 'UTC')
        AND EXISTS (SELECT 1 FROM locked_queue)
      RETURNING id
    ),
    reviewed_queue AS (
      UPDATE moderation_queue SET status = ${status}, reviewed_by = ${reviewer}, reviewed_at = now()
      WHERE id IN (SELECT id FROM locked_queue) AND EXISTS (SELECT 1 FROM changed)
      RETURNING id
    )
    INSERT INTO audit_events (actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${reviewer}, 'moderation.review', ${type}, ${id}::uuid, 'succeeded',
      jsonb_build_object('status', ${status}::text)
    FROM reviewed_queue LIMIT 1 RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Submission is missing, already reviewed, or changed");
}

export async function reviewAlteration(id: string, status: ReviewStatus, reviewer: string) {
  const alteration = await db.query.alterations.findFirst({ where: eq(alterations.id, id) });
  if (!alteration) throw error(404, "Alteration not found");
  if (alteration.status !== "pending") throw error(409, "Alteration has already been reviewed");

  // Rejections can clear malformed legacy proposals rather than getting stuck.
  let appliedCte = sql`SELECT id FROM locked_alteration`;
  let locationCtes = sql``;
  if (status === "approved") {
    const target = getAlterationTarget(alteration);
    if (!target) throw error(400, "Alteration must reference exactly one listing");
    let value;
    try {
      value = parseAlterationValue(target.type, alteration.fieldName, alteration.newValue);
    } catch (cause) {
      throw error(400, cause instanceof Error ? cause.message : "Invalid alteration");
    }
    const listing = await getReviewListing(target.type, target.id);
    if (!listing || listing.status !== "approved") throw error(409, "Target listing is not approved");
    if (alteration.fieldName === "location") {
      const snapshot = await getLocationSnapshot(listing.addressId);
      if (JSON.stringify(snapshot) !== alteration.oldValue) {
        throw error(409, "Listing location changed or legacy snapshot is ambiguous; request a new suggestion");
      }
      const location = parseLocationValue(alteration.newValue);
      // Lock exact listing/address state, then create a new address instead of modifying a
      // potentially shared address. The insert, relink, review and audit use one statement.
      locationCtes = sql`
        locked_listing AS MATERIALIZED (
          SELECT id, address_id FROM ${tables[target.type]}
          WHERE id = ${target.id} AND status = 'approved'
            AND address_id IS NOT DISTINCT FROM ${snapshot.addressId}::uuid
            AND EXISTS (SELECT 1 FROM locked_alteration)
          FOR UPDATE
        ),
        locked_address AS MATERIALIZED (
          SELECT id FROM addresses
          WHERE id = ${snapshot.addressId}::uuid AND EXISTS (SELECT 1 FROM locked_listing)
            AND jsonb_build_object(
              'address', address, 'city', city, 'state', state, 'country', country,
              'postalCode', postal_code, 'latitude', latitude, 'longitude', longitude
            ) = ${JSON.stringify(snapshot.location)}::jsonb
          FOR UPDATE
        ),
        new_address AS (
          INSERT INTO addresses (address, city, state, country, postal_code, latitude, longitude)
          SELECT ${location.address}::text, ${location.city}::text, ${location.state}::text, ${location.country}::text,
            ${location.postalCode}::text, ${location.latitude}::double precision, ${location.longitude}::double precision
          FROM locked_listing
          WHERE address_id IS NULL OR EXISTS (SELECT 1 FROM locked_address)
          RETURNING id
        ),
      `;
      appliedCte = sql`
        UPDATE ${tables[target.type]} SET address_id = new_address.id, updated_at = now()
        FROM new_address WHERE ${tables[target.type]}.id IN (SELECT id FROM locked_listing)
        RETURNING ${tables[target.type]}.id
      `;
    } else {
      const current = (listing as unknown as Record<string, unknown>)[alteration.fieldName];
      const snapshot = serializeAlterationValue(current);
      if (snapshot !== alteration.oldValue && !(snapshot === null && alteration.oldValue === "")) {
        throw error(409, "Listing field changed or legacy snapshot is ambiguous; request a new suggestion");
      }
      // All names originate from the entity-specific allowlist above; quote identifiers.
      const column = sql.identifier(alteration.fieldName.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase()));
      const dbValue = isJsonAlterationField(alteration.fieldName) ? JSON.stringify(value) : value;
      const oldDbValue = isJsonAlterationField(alteration.fieldName) && current != null
        ? JSON.stringify(current)
        : current;
      const rename = alteration.fieldName === "name"
        ? sql`, slug = ${await generateUniqueSlug(String(value), target.type, target.id)}`
        : sql``;
      appliedCte = sql`
        UPDATE ${tables[target.type]}
        SET ${column} = ${dbValue}, updated_at = now()${rename}
        WHERE id = ${target.id} AND status = 'approved'
          AND ${column} IS NOT DISTINCT FROM ${oldDbValue}
          AND EXISTS (SELECT 1 FROM locked_alteration)
        RETURNING id
      `;
    }
  }
  const result = await db.execute(sql`
    WITH locked_queue AS MATERIALIZED (${queueLock("alteration", id)}),
    locked_alteration AS MATERIALIZED (
      SELECT id FROM alterations
      WHERE id = ${id} AND status = 'pending' AND EXISTS (SELECT 1 FROM locked_queue)
      FOR UPDATE
    ),
    ${locationCtes}
    applied AS (${appliedCte}),
    reviewed AS (
      UPDATE alterations SET status = ${status}, reviewed_by = ${reviewer}, reviewed_at = now()
      WHERE id IN (SELECT id FROM locked_alteration) AND EXISTS (SELECT 1 FROM applied)
      RETURNING id
    ),
    reviewed_queue AS (
      UPDATE moderation_queue SET status = ${status}, reviewed_by = ${reviewer}, reviewed_at = now()
      WHERE id IN (SELECT id FROM locked_queue) AND EXISTS (SELECT 1 FROM reviewed)
      RETURNING id
    )
    INSERT INTO audit_events (actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${reviewer}, 'moderation.review', 'alteration', ${id}::uuid, 'succeeded',
      jsonb_build_object('status', ${status}::text)
    FROM reviewed_queue LIMIT 1 RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Alteration is missing, already reviewed, or changed");
  return db.query.alterations.findFirst({ where: eq(alterations.id, id) });
}


/** Admin direct location edits use the same validation and copy-on-write rule as reviews.
 * A shared address is never mutated in place. The listing, new address and audit commit together. */
export async function updateAdminLocation(type: ListingType, id: string, observedUpdatedAt: Date,
  raw: string, reviewer: string) {
  let location;
  try { location = parseLocationValue(raw); }
  catch (cause) { throw error(400, cause instanceof Error ? cause.message : "Invalid location"); }
  const addressId = crypto.randomUUID();
  const result = await db.execute(sql`
    WITH target AS MATERIALIZED (
      SELECT id FROM ${tables[type]} WHERE id = ${id}
        AND date_trunc('milliseconds', updated_at) = (${observedUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      FOR UPDATE
    ),
    new_address AS (
      INSERT INTO addresses(id, address, city, state, country, postal_code, latitude, longitude)
      SELECT ${addressId}::uuid, ${location.address}, ${location.city}, ${location.state}, ${location.country},
        ${location.postalCode}, ${location.latitude}::double precision, ${location.longitude}::double precision
      FROM target RETURNING id
    ),
    changed AS (
      UPDATE ${tables[type]} SET address_id = (SELECT id FROM new_address),
        updated_at = GREATEST(now() AT TIME ZONE 'UTC', updated_at + interval '1 millisecond')
      WHERE id IN (SELECT id FROM target) AND EXISTS (SELECT 1 FROM new_address) RETURNING id
    )
    INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${reviewer}, 'listing.location.update', ${type}, id, 'succeeded', '{}'::jsonb
    FROM changed RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Listing changed; refresh and retry");
}
