import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import { files } from "$lib/db/schemas";
import { eq, and } from "drizzle-orm";
import { findListingAccess } from "$lib/server/listing-lookup";
import { canReadListingFiles } from "$lib/server/listing-visibility";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async ({ url, locals }) => {
  const entityType = url.searchParams.get("entity_type");
  const entityId = url.searchParams.get("entity_id");
  const fileType = url.searchParams.get("file_type") as "image" | "document" | null;

  if (
    (entityType !== "hike" && entityType !== "camping_site" && entityType !== "backpacking") ||
    !entityId ||
    !isValidUuid(entityId)
  ) {
    return json({ error: "Valid entity_type and entity_id are required" }, { status: 400 });
  }

  const listing = await findListingAccess(entityType, entityId);
  if (!canReadListingFiles(listing, locals.user)) {
    throw error(404, "Listing not found");
  }

  const conditions = [eq(files.entityType, entityType), eq(files.entityId, entityId)];

  if (fileType) {
    conditions.push(eq(files.fileType, fileType));
  }

  const results = await db.query.files.findMany({
    where: and(...conditions),
  });

  // Strip the uploader's user ID from the response
  const publicResults = results.map(({ uploadedBy: _uploadedBy, ...rest }) => rest);

  // Only responses for approved listings may be cached
  return json(publicResults, {
    headers: {
      "Cache-Control":
        listing?.status === "approved"
          ? "public, s-maxage=3600, stale-while-revalidate=86400"
          : "private, no-store",
    },
  });
};
