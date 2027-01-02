import type { PhotoCredit } from "$lib/photo-credit";
import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import { hikes, addresses, ratingAggregates, councils, tripCompletions } from "$lib/db/schemas";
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
      id: hikes.id,
      slug: hikes.slug,
      name: hikes.name,
      description: hikes.description,
      addressId: hikes.addressId,
      difficulty: hikes.difficulty,
      distance: hikes.distance,
      distanceUnit: hikes.distanceUnit,
      duration: hikes.duration,
      durationUnit: hikes.durationUnit,
      elevation: hikes.elevation,
      elevationUnit: hikes.elevationUnit,
      trailType: hikes.trailType,
      features: hikes.features,
      dogFriendly: hikes.dogFriendly,
      permitsRequired: hikes.permitsRequired,
      bestSeason: hikes.bestSeason,
      waterSources: hikes.waterSources,
      parkingInfo: hikes.parkingInfo,
      status: hikes.status,
      featured: hikes.featured,
      createdBy: hikes.createdBy,
      createdAt: hikes.createdAt,
      councilId: hikes.councilId,
      updatedAt: hikes.updatedAt,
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
        WHERE entity_id = ${hikes.id}
          AND entity_type = 'hike'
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
        WHERE entity_id = ${hikes.id}
          AND entity_type = 'hike'
          AND file_type = 'image'
        ORDER BY is_banner DESC, created_at ASC
        LIMIT 1
      )`.as("banner_credit"),
    })
    .from(hikes)
    .leftJoin(addresses, eq(hikes.addressId, addresses.id))
    .leftJoin(councils, eq(hikes.councilId, councils.id))
    .leftJoin(ratingAggregates, eq(hikes.id, ratingAggregates.hikeId))
    .where(eq(hikes.slug, params.id))
    .limit(1);

  const hike = rows[0];

  if (!hike) {
    throw error(404, "Hike not found");
  }

  // Unapproved hikes are visible only to admins and the submitter
  if (!canViewEntity(locals.user, hike)) {
    throw error(404, "Hike not found");
  }

  // The submitter's account ID is only needed here; it is not part of the response.
  const { createdBy, ...listing } = hike;

  // Normalize LEFT JOIN results: null out nested objects when join missed
  const result = {
    ...listing,
    address: hike.address?.id != null ? hike.address : null,
    council: hike.council?.id != null ? hike.council : null,
    ratingAggregate:
      hike.ratingAggregate?.averageRating != null
        ? {
            averageRating: hike.ratingAggregate.averageRating,
            totalRatings: hike.ratingAggregate.totalRatings ?? 0,
            totalReviews: hike.ratingAggregate.totalReviews ?? 0,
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

  const hike = await db.query.hikes.findFirst({
    where: eq(hikes.slug, event.params.id),
  });

  if (!hike) {
    throw error(404, "Hike not found");
  }

  // Members may only edit their own pending submissions.
  if (user.role !== "admin" && (hike.createdBy !== user.id || hike.status !== "pending")) {
    throw error(403, "Not authorized to edit this hike");
  }

  const body = await event.request.json();

  let slug = hike.slug;
  if (body.name && body.name !== hike.name) {
    slug = await generateUniqueSlug(body.name, "hike", hike.id);
  }

  // Support partial updates - only update fields that are provided
  const updateData: any = {
    updatedAt: new Date(),
    slug,
  };

  // Add provided fields to update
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
  ];

  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updateData[field] = body[field];
    }
  }

  const [updatedHike] = await db
    .update(hikes)
    .set(updateData)
    .where(
      user.role === "admin"
        ? eq(hikes.id, hike.id)
        : and(eq(hikes.id, hike.id), eq(hikes.createdBy, user.id), eq(hikes.status, "pending"))
    )
    .returning();

  if (!updatedHike) throw error(409, "Listing changed; submit a moderated alteration instead");
  return json(updatedHike);
};

export const DELETE: RequestHandler = async (event) => {
  const user = requireAuth(event);

  const hike = await db.query.hikes.findFirst({
    where: eq(hikes.slug, event.params.id),
  });

  if (!hike) {
    throw error(404, "Hike not found");
  }

  // Permanent deletion is reserved for human administrators.
  if (user.role !== "admin") {
    throw error(403, "Not authorized to delete this hike");
  }

  // Capture which users logged completions against this hike before the
  // delete cascades away their trip_completions rows, so lifetime totals can
  // be recomputed afterward instead of going stale.
  const affectedUsers = await db
    .selectDistinct({ userId: tripCompletions.userId })
    .from(tripCompletions)
    .where(eq(tripCompletions.hikeId, hike.id));

  const fileUrls = await deleteListingRecords("hike", hike.id);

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
        `Failed to recompute completion stats for user ${u.userId} after deleting hike ${hike.id}:`,
        err
      );
    }
  }

  return json({ success: true });
};
