import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import { alterations, moderationQueue, VALID_STATUSES } from "$lib/db/schemas";
import { eq, and, desc, or } from "drizzle-orm";
import { requireAuth } from "$lib/auth/middleware";
import { requireExactlyOneEntityRef } from "$lib/server/entity-refs";
import { parseAlterationValue, serializeAlterationValue } from "$lib/server/alteration-values";
import {
  getReviewListing,
  getLocationSnapshot,
  requireCouncil,
} from "$lib/server/review-moderation";
import { parseLimit, parseOffset } from "$lib/utils/pagination";
import { isValidUuid } from "$lib/utils/uuid";
import { lockListing } from "$lib/server/listing-lock";

export const GET: RequestHandler = async ({ url, locals }) => {
  const status = url.searchParams.get("status");
  const hikeId = url.searchParams.get("hike_id");
  const campingSiteId = url.searchParams.get("camping_site_id");
  const backpackingId = url.searchParams.get("backpacking_id");
  const limit = parseLimit(url.searchParams.get("limit"));
  const offset = parseOffset(url.searchParams.get("offset"));

  const conditions = [];
  if (status && !VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])) {
    throw error(400, "Invalid status");
  }
  if ([hikeId, campingSiteId, backpackingId].some((id) => id !== null && !isValidUuid(id))) {
    throw error(400, "Invalid listing ID");
  }
  const user = locals.user;
  if (user?.role !== "admin") {
    conditions.push(
      user
        ? or(eq(alterations.status, "approved"), eq(alterations.submittedBy, user.id))
        : eq(alterations.status, "approved")
    );
  }

  if (status) {
    conditions.push(eq(alterations.status, status as "pending" | "approved" | "rejected"));
  }

  if (hikeId) {
    conditions.push(eq(alterations.hikeId, hikeId));
  }

  if (campingSiteId) {
    conditions.push(eq(alterations.campingSiteId, campingSiteId));
  }

  if (backpackingId) {
    conditions.push(eq(alterations.backpackingId, backpackingId));
  }

  const results = await db.query.alterations.findMany({
    where: conditions.length > 0 ? and(...conditions) : undefined,
    limit,
    offset,
    orderBy: [desc(alterations.createdAt)],
  });

  const visible = results.map((item) =>
    user?.role === "admin" || item.submittedBy === user?.id
      ? item
      : {
          id: item.id,
          hikeId: item.hikeId,
          campingSiteId: item.campingSiteId,
          backpackingId: item.backpackingId,
          fieldName: item.fieldName,
          status: item.status,
          createdAt: item.createdAt,
        }
  );
  return json(visible, { headers: { "Cache-Control": "no-store" } });
};

export const POST: RequestHandler = async (event) => {
  const user = requireAuth(event);
  const body = await event.request.json().catch(() => null);
  if (!body || typeof body !== "object") throw error(400, "Invalid request");
  const { hikeId, campingSiteId, backpackingId, fieldName, newValue, reason } = body;
  if (
    typeof fieldName !== "string" ||
    (reason != null && (typeof reason !== "string" || reason.length > 2000))
  ) {
    throw error(400, "Invalid field or reason");
  }

  if (!fieldName || newValue === undefined || newValue === null) {
    throw error(400, "fieldName and newValue are required");
  }

  requireExactlyOneEntityRef(
    { hikeId, campingSiteId, backpackingId },
    {
      missing: "Either hikeId, campingSiteId, or backpackingId is required",
      tooMany: "Cannot alter more than one entity at once",
    }
  );

  if (hikeId != null && (typeof hikeId !== "string" || !isValidUuid(hikeId))) {
    throw error(400, "hikeId must be a valid UUID");
  }
  if (campingSiteId != null && (typeof campingSiteId !== "string" || !isValidUuid(campingSiteId))) {
    throw error(400, "campingSiteId must be a valid UUID");
  }
  if (backpackingId != null && (typeof backpackingId !== "string" || !isValidUuid(backpackingId))) {
    throw error(400, "backpackingId must be a valid UUID");
  }

  const entityType = hikeId ? "hike" : backpackingId ? "backpacking" : "camping_site";
  let parsed;
  try {
    parsed = parseAlterationValue(entityType, fieldName, newValue);
  } catch (cause) {
    throw error(400, cause instanceof Error ? cause.message : "Invalid alteration");
  }
  if (fieldName === "councilId") await requireCouncil(parsed as string);

  const listing = await getReviewListing(entityType, hikeId || campingSiteId || backpackingId);
  // Owners may also suggest edits while their listing waits for review. Those can only be
  // approved once the listing itself is.
  const ownPending = listing?.status === "pending" && listing.createdBy === user.id;
  if (!listing || (listing.status !== "approved" && !ownPending)) {
    throw error(404, "Listing not found");
  }
  const oldValue =
    fieldName === "location"
      ? JSON.stringify(await getLocationSnapshot(listing.addressId))
      : serializeAlterationValue((listing as unknown as Record<string, unknown>)[fieldName]);
  const id = crypto.randomUUID();
  const [, inserted] = await db.batch([
    // Waits out a deletion of this listing, and makes one wait for this proposal.
    lockListing(hikeId || campingSiteId || backpackingId),
    db
      .insert(alterations)
      .values({
        id,
        hikeId: hikeId || null,
        campingSiteId: campingSiteId || null,
        backpackingId: backpackingId || null,
        fieldName,
        oldValue,
        newValue: serializeAlterationValue(parsed)!,
        reason,
        status: "pending",
        submittedBy: user.id,
      })
      .returning(),
    db
      .insert(moderationQueue)
      .values({ entityType: "alteration", entityId: id, status: "pending" }),
  ]);
  const [newAlteration] = inserted;

  return json(newAlteration, { status: 201 });
};
