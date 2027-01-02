import type { PhotoCredit } from "$lib/photo-credit";
import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import {
  campingSites,
  addresses,
  ratingAggregates,
  councils,
  tripCompletions,
} from "$lib/db/schemas";
import { eq, sql, and, isNull } from "drizzle-orm";
import { isValidUuid } from "$lib/utils/uuid";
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
      id: campingSites.id,
      slug: campingSites.slug,
      name: campingSites.name,
      description: campingSites.description,
      addressId: campingSites.addressId,
      capacity: campingSites.capacity,
      amenities: campingSites.amenities,
      facilities: campingSites.facilities,
      reservationInfo: campingSites.reservationInfo,
      costPerNight: campingSites.costPerNight,
      baseFee: campingSites.baseFee,
      operatingSeasonStart: campingSites.operatingSeasonStart,
      operatingSeasonEnd: campingSites.operatingSeasonEnd,
      petPolicy: campingSites.petPolicy,
      reservationRequired: campingSites.reservationRequired,
      siteType: campingSites.siteType,
      cubCampingApproved: campingSites.cubCampingApproved,
      firePolicy: campingSites.firePolicy,
      status: campingSites.status,
      featured: campingSites.featured,
      createdBy: campingSites.createdBy,
      createdAt: campingSites.createdAt,
      councilId: campingSites.councilId,
      updatedAt: campingSites.updatedAt,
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
        WHERE entity_id = ${campingSites.id}
          AND entity_type = 'camping_site'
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
        WHERE entity_id = ${campingSites.id}
          AND entity_type = 'camping_site'
          AND file_type = 'image'
        ORDER BY is_banner DESC, created_at ASC
        LIMIT 1
      )`.as("banner_credit"),
    })
    .from(campingSites)
    .leftJoin(addresses, eq(campingSites.addressId, addresses.id))
    .leftJoin(councils, eq(campingSites.councilId, councils.id))
    .leftJoin(ratingAggregates, eq(campingSites.id, ratingAggregates.campingSiteId))
    .where(eq(campingSites.slug, params.id))
    .limit(1);

  const campingSite = rows[0];

  if (!campingSite) {
    throw error(404, "Camping site not found");
  }

  // Unapproved camping sites are visible only to admins and the submitter
  if (!canViewEntity(locals.user, campingSite)) {
    throw error(404, "Camping site not found");
  }

  // The submitter's account ID is only needed here; it is not part of the response.
  const { createdBy, ...listing } = campingSite;

  // Normalize LEFT JOIN results: null out nested objects when join missed
  const result = {
    ...listing,
    address: campingSite.address?.id != null ? campingSite.address : null,
    council: campingSite.council?.id != null ? campingSite.council : null,
    ratingAggregate:
      campingSite.ratingAggregate?.averageRating != null
        ? {
            averageRating: campingSite.ratingAggregate.averageRating,
            totalRatings: campingSite.ratingAggregate.totalRatings ?? 0,
            totalReviews: campingSite.ratingAggregate.totalReviews ?? 0,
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

  const campingSite = await db.query.campingSites.findFirst({
    where: eq(campingSites.slug, event.params.id),
  });

  if (!campingSite) {
    throw error(404, "Camping site not found");
  }

  // Members may only edit their own pending submissions.
  if (
    user.role !== "admin" &&
    (campingSite.createdBy !== user.id || campingSite.status !== "pending")
  ) {
    throw error(403, "Not authorized to edit this camping site");
  }

  const body = await event.request.json();

  // Support partial updates - only update fields that are provided
  const updateData: any = {
    updatedAt: new Date(),
  };

  // Add provided fields to update
  const allowedFields = [
    "name",
    "description",
    "councilId",
    "capacity",
    "amenities",
    "facilities",
    "reservationInfo",
    "costPerNight",
    "baseFee",
    "operatingSeasonStart",
    "operatingSeasonEnd",
    "petPolicy",
    "reservationRequired",
    "siteType",
    "firePolicy",
  ];

  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updateData[field] = body[field];
    }
  }

  // A safety claim, so members cannot set it on their own listings.
  if (body.cubCampingApproved !== undefined) {
    if (user.role !== "admin") throw error(403, "Only an admin can set Cub Scout approval");
    if (typeof body.cubCampingApproved !== "boolean") {
      throw error(400, "cubCampingApproved must be a boolean");
    }
    updateData.cubCampingApproved = body.cubCampingApproved;
  }

  // Approval is for one place. The admin says which one they saw, and it is refused if the site
  // has moved since. Removing approval needs no such check.
  let samePlace;
  if (body.cubCampingApproved === true) {
    if (body.addressId !== null && !isValidUuid(body.addressId)) {
      throw error(400, "addressId of the approved location is required");
    }
    samePlace = body.addressId
      ? eq(campingSites.addressId, body.addressId)
      : isNull(campingSites.addressId);
  }

  let slug = campingSite.slug;
  if (body.name && body.name !== campingSite.name) {
    slug = await generateUniqueSlug(body.name, "camping_site", campingSite.id);
  }
  updateData.slug = slug;

  const [updatedCampingSite] = await db
    .update(campingSites)
    .set(updateData)
    .where(
      user.role === "admin"
        ? and(eq(campingSites.id, campingSite.id), samePlace)
        : and(
            eq(campingSites.id, campingSite.id),
            eq(campingSites.createdBy, user.id),
            eq(campingSites.status, "pending")
          )
    )
    .returning();

  if (!updatedCampingSite)
    throw error(
      409,
      samePlace
        ? "The location has changed. Reload the page and check it again."
        : "Listing changed; submit a moderated alteration instead"
    );
  return json(updatedCampingSite);
};

export const DELETE: RequestHandler = async (event) => {
  const user = requireAuth(event);

  const campingSite = await db.query.campingSites.findFirst({
    where: eq(campingSites.slug, event.params.id),
  });

  if (!campingSite) {
    throw error(404, "Camping site not found");
  }

  // Permanent deletion is reserved for human administrators.
  if (user.role !== "admin") {
    throw error(403, "Not authorized to delete this camping site");
  }

  // Capture which users logged completions against this camping site before
  // the delete cascades away their trip_completions rows, so lifetime totals
  // can be recomputed afterward instead of going stale.
  const affectedUsers = await db
    .selectDistinct({ userId: tripCompletions.userId })
    .from(tripCompletions)
    .where(eq(tripCompletions.campingSiteId, campingSite.id));

  const fileUrls = await deleteListingRecords("camping_site", campingSite.id);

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
        `Failed to recompute completion stats for user ${u.userId} after deleting camping site ${campingSite.id}:`,
        err
      );
    }
  }

  return json({ success: true });
};
