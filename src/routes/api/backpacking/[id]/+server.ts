import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import {
  backpacking,
  addresses,
  ratingAggregates,
  files,
  councils,
  tripCompletions,
} from "$lib/db/schemas";
import { eq, sql, and } from "drizzle-orm";
import { requireAuth } from "$lib/auth/middleware";
import { isPrivilegedUser } from "$lib/auth/helpers";
import { deleteFile } from "$lib/storage/blob";
import { getAttribution } from "$lib/server/attribution";
import { generateUniqueSlug } from "$lib/server/slug";
import { recomputeCompletionStats } from "$lib/server/completions";

export const GET: RequestHandler = async ({ params, locals }) => {
  const rows = await db
    .select({
      id: backpacking.id,
      slug: backpacking.slug,
      name: backpacking.name,
      description: backpacking.description,
      addressId: backpacking.addressId,
      difficulty: backpacking.difficulty,
      distance: backpacking.distance,
      distanceUnit: backpacking.distanceUnit,
      duration: backpacking.duration,
      durationUnit: backpacking.durationUnit,
      elevation: backpacking.elevation,
      elevationUnit: backpacking.elevationUnit,
      trailType: backpacking.trailType,
      features: backpacking.features,
      dogFriendly: backpacking.dogFriendly,
      permitsRequired: backpacking.permitsRequired,
      bestSeason: backpacking.bestSeason,
      waterSources: backpacking.waterSources,
      parkingInfo: backpacking.parkingInfo,
      numberOfDays: backpacking.numberOfDays,
      numberOfNights: backpacking.numberOfNights,
      campingStyle: backpacking.campingStyle,
      resupplyPoints: backpacking.resupplyPoints,
      waterAvailability: backpacking.waterAvailability,
      waypoints: backpacking.waypoints,
      status: backpacking.status,
      featured: backpacking.featured,
      createdBy: backpacking.createdBy,
      researchedByAgent: sql<boolean>`EXISTS (SELECT 1 FROM ai_submissions p
        WHERE p.status = 'approved' AND p.operation = 'create' AND p.entity_type = 'backpacking'
          AND p.approved_entity_id = ${backpacking.id})`.as("researched_by_agent"),
      createdAt: backpacking.createdAt,
      councilId: backpacking.councilId,
      updatedAt: backpacking.updatedAt,
      address: {
        id: addresses.id,
        address: addresses.address,
        city: addresses.city,
        state: addresses.state,
        country: addresses.country,
        postalCode: addresses.postalCode,
        latitude: addresses.latitude,
        longitude: addresses.longitude,
      },
      council: {
        id: councils.id,
        name: councils.name,
        councilNumber: councils.councilNumber,
        headquartersCity: councils.headquartersCity,
        headquartersState: councils.headquartersState,
      },
      ratingAggregate: {
        averageRating: ratingAggregates.averageRating,
        totalRatings: ratingAggregates.totalRatings,
        totalReviews: ratingAggregates.totalReviews,
      },
      bannerImageUrl: sql<string | null>`(
        SELECT file_url FROM files
        WHERE entity_id = ${backpacking.id}
          AND entity_type = 'backpacking'
          AND file_type = 'image'
        ORDER BY is_banner DESC, created_at ASC
        LIMIT 1
      )`.as("banner_image_url"),
    })
    .from(backpacking)
    .leftJoin(addresses, eq(backpacking.addressId, addresses.id))
    .leftJoin(councils, eq(backpacking.councilId, councils.id))
    .leftJoin(ratingAggregates, eq(backpacking.id, ratingAggregates.backpackingId))
    .where(eq(backpacking.slug, params.id))
    .limit(1);

  const entry = rows[0];

  if (!entry) {
    throw error(404, "Backpacking not found");
  }

  if (!isPrivilegedUser(locals.user) && entry.status !== "approved") {
    throw error(404, "Backpacking not found");
  }

  const result = {
    ...entry,
    address: entry.address?.id != null ? entry.address : null,
    council: entry.council?.id != null ? entry.council : null,
    ratingAggregate:
      entry.ratingAggregate?.averageRating != null
        ? {
            averageRating: entry.ratingAggregate.averageRating,
            totalRatings: entry.ratingAggregate.totalRatings ?? 0,
            totalReviews: entry.ratingAggregate.totalReviews ?? 0,
          }
        : null,
  };

  const attribution = entry.researchedByAgent
    ? { displayName: "Adventure Spark · AI research reviewed by an administrator", unitLabel: null }
    : await getAttribution(entry.createdBy);
  const { createdBy: _createdBy, ...visible } = result;
  const resultWithAttribution = {
    ...visible,
    submitterName: attribution.displayName,
    submitterUnit: attribution.unitLabel,
  };

  if (result.status === "approved") {
    return json(resultWithAttribution, {
      headers: {
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=7200",
      },
    });
  }
  return json(resultWithAttribution, { headers: { "Cache-Control": "no-store" } });
};

export const PUT: RequestHandler = async (event) => {
  const user = requireAuth(event);

  const entry = await db.query.backpacking.findFirst({
    where: eq(backpacking.slug, event.params.id),
  });

  if (!entry) {
    throw error(404, "Backpacking not found");
  }

  if (user.role !== "admin" && (entry.createdBy !== user.id || entry.status !== "pending")) {
    throw error(403, "Not authorized to edit this entry");
  }

  const body = await event.request.json();

  let slug = entry.slug;
  if (body.name && body.name !== entry.name) {
    slug = await generateUniqueSlug(body.name, "backpacking", entry.id);
  }

  const updateData: any = {
    updatedAt: new Date(),
  };

  const allowedFields = [
    "name",
    "description",
    "councilId",
    "difficulty",
    "distance",
    "distanceUnit",
    "duration",
    "durationUnit",
    "elevation",
    "elevationUnit",
    "trailType",
    "features",
    "permitsRequired",
    "bestSeason",
    "waterSources",
    "parkingInfo",
    "dogFriendly",
    "numberOfDays",
    "numberOfNights",
    "campingStyle",
    "waterAvailability",
    "waypoints",
  ];

  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updateData[field] = body[field];
    }
  }

  updateData.slug = slug;

  const mutation = db
    .update(backpacking)
    .set(updateData)
    .where(
      user.role === "admin"
        ? eq(backpacking.id, entry.id)
        : and(eq(backpacking.id, entry.id), eq(backpacking.createdBy, user.id), eq(backpacking.status, "pending"))
    )
    .returning({ id: backpacking.id });
  const result = await db.execute(sql`
    WITH changed AS (${mutation})
    INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${user.id}, 'listing.update', 'backpacking', id, 'succeeded', '{}'::jsonb
    FROM changed RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Listing changed; submit a moderated alteration instead");
  const updated = await db.query.backpacking.findFirst({ where: eq(backpacking.id, entry.id) });
  return json(updated);
};

export const DELETE: RequestHandler = async (event) => {
  const user = requireAuth(event);

  const entry = await db.query.backpacking.findFirst({
    where: eq(backpacking.slug, event.params.id),
  });

  if (!entry) {
    throw error(404, "Backpacking not found");
  }

  if (user.role !== "admin") {
    throw error(403, "Not authorized to delete this entry");
  }

  // Delete associated files from Vercel Blob and DB
  const entityFiles = await db.query.files.findMany({
    where: eq(files.entityId, entry.id),
  });

  await Promise.allSettled(
    entityFiles.map((f) => {
      const pathname = new URL(f.fileUrl).pathname;
      return deleteFile(pathname);
    })
  );

  if (entityFiles.length > 0) {
    await db.delete(files).where(eq(files.entityId, entry.id));
  }

  // Capture which users logged completions against this trip before the
  // delete cascades away their trip_completions rows, so lifetime totals can
  // be recomputed afterward instead of going stale.
  const affectedUsers = await db
    .selectDistinct({ userId: tripCompletions.userId })
    .from(tripCompletions)
    .where(eq(tripCompletions.backpackingId, entry.id));

  const deletion = await db.execute(sql`
    WITH removed AS (
      DELETE FROM ${backpacking} WHERE id = ${entry.id} RETURNING id
    ), cleared_queue AS (
      DELETE FROM moderation_queue WHERE entity_type = 'backpacking' AND entity_id IN (SELECT id FROM removed)
    )
    INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${user.id}, 'listing.delete', 'backpacking', id, 'succeeded', '{}'::jsonb
    FROM removed RETURNING id
  `);
  if (!deletion.rows.length) throw error(409, "Listing already deleted");


  for (const u of affectedUsers) {
    try {
      await recomputeCompletionStats(u.userId);
    } catch (err) {
      console.error(
        `Failed to recompute completion stats for user ${u.userId} after deleting backpacking trip ${entry.id}:`,
        err
      );
    }
  }

  return json({ success: true });
};

