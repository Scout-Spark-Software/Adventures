import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import {
  moderationQueue,
  hikes,
  campingSites,
  backpacking,
  alterations,
  VALID_STATUSES,
} from "$lib/db/schemas";
import { eq, and, desc, inArray } from "drizzle-orm";
import { requireModerator } from "$lib/auth/middleware";
import { parseLimit, parseOffset } from "$lib/utils/pagination";
import { isReviewType, isReviewStatus } from "$lib/server/alteration-values";
import { reviewListing, reviewAlteration } from "$lib/server/review-moderation";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async (event) => {
  requireModerator(event);
  const { url } = event;

  const status = url.searchParams.get("status") || "pending";
  const entityType = url.searchParams.get("entity_type");
  if (!VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])) throw error(400, "Invalid status");
  if (entityType !== null && !isReviewType(entityType)) throw error(400, "Invalid entity type");
  const limit = parseLimit(url.searchParams.get("limit"));
  const offset = parseOffset(url.searchParams.get("offset"));

  const conditions = [eq(moderationQueue.status, status as "pending" | "approved" | "rejected")];

  if (entityType) {
    conditions.push(eq(moderationQueue.entityType, entityType));
  }

  const queueItems = await db.query.moderationQueue.findMany({
    where: and(...conditions),
    limit,
    offset,
    orderBy: [desc(moderationQueue.createdAt)],
  });

  // Batch-fetch entities grouped by type (avoids N+1)
  const hikeIds = queueItems.filter((i) => i.entityType === "hike").map((i) => i.entityId);
  const campingIds = queueItems
    .filter((i) => i.entityType === "camping_site")
    .map((i) => i.entityId);
  const backpackingIds = queueItems
    .filter((i) => i.entityType === "backpacking")
    .map((i) => i.entityId);
  const alterationIds = queueItems
    .filter((i) => i.entityType === "alteration")
    .map((i) => i.entityId);

  const [hikeRows, campingRows, backpackingRows, alterationRows] = await Promise.all([
    hikeIds.length > 0 ? db.query.hikes.findMany({ where: inArray(hikes.id, hikeIds) }) : [],
    campingIds.length > 0
      ? db.query.campingSites.findMany({
          where: inArray(campingSites.id, campingIds),
        })
      : [],
    backpackingIds.length > 0
      ? db.query.backpacking.findMany({
          where: inArray(backpacking.id, backpackingIds),
        })
      : [],
    alterationIds.length > 0
      ? db.query.alterations.findMany({
          where: inArray(alterations.id, alterationIds),
        })
      : [],
  ]);

  const entityMap = new Map<string, unknown>();
  for (const h of hikeRows) entityMap.set(h.id, h);
  for (const c of campingRows) entityMap.set(c.id, c);
  for (const b of backpackingRows) entityMap.set(b.id, b);
  for (const a of alterationRows) entityMap.set(a.id, a);

  const enrichedItems = queueItems.map((item) => ({
    ...item,
    entity: entityMap.get(item.entityId) ?? null,
  }));

  return json(enrichedItems, { headers: { "Cache-Control": "no-store" } });
};

export const PUT: RequestHandler = async (event) => {
  const user = requireModerator(event);
  const body = await event.request.json().catch(() => null);
  if (!body || !isReviewType(body.entityType) || !isReviewStatus(body.status) ||
      typeof body.entityId !== "string" || !isValidUuid(body.entityId)) {
    throw error(400, "Valid entityType, entityId and review status are required");
  }
  if (body.entityType === "alteration") {
    await reviewAlteration(body.entityId, body.status, user.id);
  } else {
    const version = body.expectedUpdatedAt;
    if (typeof version !== "string" || !Number.isFinite(Date.parse(version))) {
      throw error(400, "Listing version is required; refresh the moderation queue");
    }
    await reviewListing(body.entityType, body.entityId, body.status, user.id, new Date(version).toISOString());
  }
  return json({ success: true });
};
