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
import { getAlterationTarget, isReviewType, isReviewStatus } from "$lib/server/alteration-values";
import { reviewListing, reviewAlteration } from "$lib/server/review-moderation";
import { isValidUuid } from "$lib/utils/uuid";
import { addModerationDetails } from "$lib/server/moderation-details";

export const GET: RequestHandler = async (event) => {
  requireModerator(event);
  const { url } = event;

  const status = url.searchParams.get("status") || "pending";
  const entityType = url.searchParams.get("entity_type");
  if (!VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number]))
    throw error(400, "Invalid status");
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
  for (const h of hikeRows) entityMap.set(`hike:${h.id}`, h);
  for (const c of campingRows) entityMap.set(`camping_site:${c.id}`, c);
  for (const b of backpackingRows) entityMap.set(`backpacking:${b.id}`, b);
  for (const a of alterationRows) entityMap.set(`alteration:${a.id}`, a);

  // Resolve the actual listing referenced by each alteration without per-card queries.
  const targets = alterationRows
    .map(getAlterationTarget)
    .filter((target): target is NonNullable<typeof target> => target !== null);
  const targetHikes = targets.filter((t) => t.type === "hike").map((t) => t.id);
  const targetCamping = targets.filter((t) => t.type === "camping_site").map((t) => t.id);
  const targetBackpacking = targets.filter((t) => t.type === "backpacking").map((t) => t.id);
  const columns = { id: true, slug: true, name: true, status: true } as const;
  const [targetHikeRows, targetCampingRows, targetBackpackingRows] = await Promise.all([
    targetHikes.length
      ? db.query.hikes.findMany({ columns, where: inArray(hikes.id, targetHikes) })
      : [],
    targetCamping.length
      ? db.query.campingSites.findMany({ columns, where: inArray(campingSites.id, targetCamping) })
      : [],
    targetBackpacking.length
      ? db.query.backpacking.findMany({
          columns,
          where: inArray(backpacking.id, targetBackpacking),
        })
      : [],
  ]);
  const targetMap = new Map<string, { id: string; slug: string; name: string; status: string }>();
  for (const h of targetHikeRows) targetMap.set(`hike:${h.id}`, h);
  for (const c of targetCampingRows) targetMap.set(`camping_site:${c.id}`, c);
  for (const b of targetBackpackingRows) targetMap.set(`backpacking:${b.id}`, b);
  const alterationMap = new Map(alterationRows.map((a) => [a.id, a]));

  const enrichedItems = queueItems.map((item) => {
    const alteration =
      item.entityType === "alteration" ? alterationMap.get(item.entityId) : undefined;
    const target = alteration ? getAlterationTarget(alteration) : null;
    const targetListing = target ? targetMap.get(`${target.type}:${target.id}`) : null;
    return {
      ...item,
      entity: entityMap.get(`${item.entityType}:${item.entityId}`) ?? null,
      target: target && targetListing ? { ...targetListing, entityType: target.type } : null,
    };
  });

  return json(await addModerationDetails(enrichedItems), {
    headers: { "Cache-Control": "no-store" },
  });
};

export const PUT: RequestHandler = async (event) => {
  const user = requireModerator(event);
  const body = await event.request.json().catch(() => null);
  if (
    !body ||
    !isReviewType(body.entityType) ||
    !isReviewStatus(body.status) ||
    typeof body.entityId !== "string" ||
    !isValidUuid(body.entityId)
  ) {
    throw error(400, "Valid entityType, entityId and review status are required");
  }
  if (body.entityType === "alteration") {
    await reviewAlteration(body.entityId, body.status, user.id);
  } else {
    const version = body.expectedUpdatedAt;
    if (typeof version !== "string" || !Number.isFinite(Date.parse(version))) {
      throw error(400, "Listing version is required; refresh the moderation queue");
    }
    await reviewListing(
      body.entityType,
      body.entityId,
      body.status,
      user.id,
      new Date(version).toISOString()
    );
  }
  return json({ success: true });
};
