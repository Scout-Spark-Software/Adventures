import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import { files } from "$lib/db/schemas";
import { eq, and } from "drizzle-orm";
import { getReviewListing } from "$lib/server/review-moderation";
import { canReadListingFiles } from "$lib/server/listing-visibility";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async ({ url, locals }) => {
  const entityType = url.searchParams.get("entity_type");
  const entityId = url.searchParams.get("entity_id");
  const fileType = url.searchParams.get("file_type");

  if ((entityType !== "hike" && entityType !== "camping_site" && entityType !== "backpacking") ||
      !entityId || !isValidUuid(entityId)) {
    throw error(400, "Valid entity_type and entity_id are required");
  }
  if (fileType !== null && fileType !== "image" && fileType !== "document") {
    throw error(400, "Invalid file_type");
  }

  const listing = await getReviewListing(entityType, entityId);
  const viewer = locals.agent ? null : locals.user;
  if (!canReadListingFiles(listing, viewer)) throw error(404, "Listing not found");

  const conditions = [eq(files.entityType, entityType), eq(files.entityId, entityId)];
  if (fileType) conditions.push(eq(files.fileType, fileType));
  const results = await db.query.files.findMany({ where: and(...conditions) });

  // Explicitly exclude uploader identities for every caller. Do not cache metadata:
  // approval, deletion and photo moderation can change what is visible.
  return json(results.map(({ uploadedBy: _uploadedBy, ...rest }) => rest), {
    headers: { "Cache-Control": "no-store" },
  });
};
