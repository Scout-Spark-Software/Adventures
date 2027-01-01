import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import { files, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { eq, and } from "drizzle-orm";
import { requireAuth } from "$lib/auth/middleware";
import { deleteFile } from "$lib/storage/blob";
import { findListingAccess } from "$lib/server/listing-lookup";
import { canReadListingFiles } from "$lib/server/listing-visibility";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async ({ params, locals }) => {
  if (!isValidUuid(params.id)) {
    throw error(404, "File not found");
  }

  const file = await db.query.files.findFirst({
    where: eq(files.id, params.id),
  });

  if (!file) {
    throw error(404, "File not found");
  }

  const listing = await findListingAccess(file.entityType, file.entityId);
  if (!canReadListingFiles(listing, locals.user)) {
    throw error(404, "File not found");
  }

  // Strip the uploader's user ID from the response
  const { uploadedBy: _uploadedBy, ...publicFile } = file;

  return json(publicFile, {
    headers: {
      "Cache-Control":
        listing?.status === "approved"
          ? "public, s-maxage=3600, stale-while-revalidate=86400"
          : "private, no-store",
    },
  });
};

export const PATCH: RequestHandler = async (event) => {
  const user = requireAuth(event);
  if (!isValidUuid(event.params.id)) throw error(404, "File not found");

  const file = await db.query.files.findFirst({
    where: eq(files.id, event.params.id),
  });

  if (!file) {
    throw error(404, "File not found");
  }

  // Only uploader or admin can update file metadata
  if (file.uploadedBy !== user.id && user.role !== "admin") {
    throw error(403, "Not authorized to update this file");
  }

  // Also verify the user owns the entity this file belongs to (or is admin)
  if (user.role !== "admin") {
    let entityCreatedBy: string | null = null;
    if (file.entityType === "hike") {
      const entity = await db.query.hikes.findFirst({ where: eq(hikes.id, file.entityId) });
      entityCreatedBy = entity?.createdBy ?? null;
    } else if (file.entityType === "camping_site") {
      const entity = await db.query.campingSites.findFirst({
        where: eq(campingSites.id, file.entityId),
      });
      entityCreatedBy = entity?.createdBy ?? null;
    } else if (file.entityType === "backpacking") {
      const entity = await db.query.backpacking.findFirst({
        where: eq(backpacking.id, file.entityId),
      });
      entityCreatedBy = entity?.createdBy ?? null;
    }
    if (entityCreatedBy !== null && entityCreatedBy !== user.id) {
      throw error(403, "Not authorized to update files for this entity");
    }
  }

  const body = await event.request.json();

  if (typeof body.isBanner === "boolean") {
    if (body.isBanner) {
      // Unset banner on all other images for this entity first
      await db
        .update(files)
        .set({ isBanner: false })
        .where(
          and(
            eq(files.entityType, file.entityType),
            eq(files.entityId, file.entityId),
            eq(files.fileType, "image")
          )
        );
    }
    await db.update(files).set({ isBanner: body.isBanner }).where(eq(files.id, file.id));
  }

  const updated = await db.query.files.findFirst({ where: eq(files.id, file.id) });
  return json(updated);
};

export const DELETE: RequestHandler = async (event) => {
  const user = requireAuth(event);
  if (!isValidUuid(event.params.id)) throw error(404, "File not found");

  const file = await db.query.files.findFirst({
    where: eq(files.id, event.params.id),
  });

  if (!file) {
    throw error(404, "File not found");
  }

  // Only uploader or admin can delete
  if (file.uploadedBy !== user.id && user.role !== "admin") {
    throw error(403, "Not authorized to delete this file");
  }

  // Finish the storage delete before responding: Workers may cancel unawaited work, and
  // dropping the record first would leave the file public with nothing pointing to it.
  try {
    await deleteFile(new URL(file.fileUrl).pathname);
  } catch (err) {
    console.error("R2 deletion failed for file", file.id, err);
    throw error(502, "Could not delete the file. Please try again.");
  }

  // Delete from database
  await db.delete(files).where(eq(files.id, event.params.id));

  return json({ success: true });
};
