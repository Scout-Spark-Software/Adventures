import type { PhotoCredit } from "$lib/photo-credit";
import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import {
  backpacking,
  addresses,
  ratingAggregates,
  councils,
  tripCompletions,
} from "$lib/db/schemas";
import { eq, sql, and } from "drizzle-orm";
import { requireAuth } from "$lib/auth/middleware";
import { canViewEntity } from "$lib/auth/helpers";
import { deleteFile } from "$lib/storage/blob";
import { getAttribution } from "$lib/server/attribution";
import { generateUniqueSlug } from "$lib/server/slug";
import { recomputeCompletionStats } from "$lib/server/completions";
import { deleteListingRecords } from "$lib/server/delete-listing";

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
      bannerCredit: sql<PhotoCredit | null>`(
        SELECT CASE
          WHEN COALESCE(credit_author, credit_source_url, credit_license) IS NULL THEN NULL
          ELSE json_build_object(
            'author', credit_author,
            'sourceUrl', credit_source_url,
            'license', credit_license,
            'licenseUrl', credit_license_url
          )
        END
        FROM files
        WHERE entity_id = ${backpacking.id}
          AND entity_type = 'backpacking'
          AND file_type = 'image'
        ORDER BY is_banner DESC, created_at ASC
        LIMIT 1
      )`.as("banner_credit"),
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

  if (!canViewEntity(locals.user, entry)) {
    throw error(404, "Backpacking not found");
  }

  // The submitter's account ID is only needed here; it is not part of the response.
  const { createdBy, ...listing } = entry;

  const result = {
    ...listing,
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

  const attribution = await getAttribution(createdBy);
  const resultWithAttribution = {
    ...result,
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

  const [updated] = await db
    .update(backpacking)
    .set(updateData)
    .where(
      user.role === "admin"
        ? eq(backpacking.id, entry.id)
        : and(
            eq(backpacking.id, entry.id),
            eq(backpacking.createdBy, user.id),
            eq(backpacking.status, "pending")
          )
    )
    .returning();

  if (!updated) throw error(409, "Listing changed; submit a moderated alteration instead");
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

  // Capture which users logged completions against this trip before the
  // delete cascades away their trip_completions rows, so lifetime totals can
  // be recomputed afterward instead of going stale.
  const affectedUsers = await db
    .selectDistinct({ userId: tripCompletions.userId })
    .from(tripCompletions)
    .where(eq(tripCompletions.backpackingId, entry.id));

  const fileUrls = await deleteListingRecords("backpacking", entry.id);

  // Storage goes last, so a failed database delete never leaves a listing without its photos.
  const deleteResults = await Promise.allSettled(
    fileUrls.map((url) => deleteFile(new URL(url).pathname))
  );
  deleteResults.forEach((result, i) => {
    if (result.status === "rejected") {
      console.error(`Failed to delete blob ${fileUrls[i]}:`, result.reason);
    }
  });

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
