import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { requireAuth } from "$lib/auth/middleware";
import { uploadFile } from "$lib/storage/blob";
import { sanitizeFilename } from "$lib/security";
import { isValidUuid } from "$lib/utils/uuid";
import { db } from "$lib/db";
import { parsePhotoCredit } from "$lib/photo-credit";
import { files, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { eq, and, count } from "drizzle-orm";

const MAX_FILES_PER_ENTITY = 6; // per file type

export const POST: RequestHandler = async (event) => {
  const user = requireAuth(event);
  const { request } = event;

  const formData = await request.formData();
  const file = formData.get("file") as File;
  const entityType = formData.get("entity_type") as "hike" | "camping_site" | "backpacking";
  const entityId = formData.get("entity_id") as string;
  const fileType = formData.get("file_type") as "image" | "document";
  const wantsBanner = formData.get("is_banner") === "true";

  if (!file) {
    throw error(400, "File is required");
  }

  if (!entityType || !["hike", "camping_site", "backpacking"].includes(entityType)) {
    throw error(400, 'entity_type must be "hike", "camping_site", or "backpacking"');
  }

  if (typeof entityId !== "string" || !isValidUuid(entityId)) {
    throw error(400, "entity_id is required");
  }

  if (!fileType || !["image", "document"].includes(fileType)) {
    throw error(400, 'file_type must be "image" or "document"');
  }

  // Verify the target entity exists before accepting the upload
  const entityExists =
    entityType === "hike"
      ? await db.query.hikes.findFirst({
          columns: { id: true, status: true, createdBy: true },
          where: eq(hikes.id, entityId),
        })
      : entityType === "camping_site"
        ? await db.query.campingSites.findFirst({
            columns: { id: true, status: true, createdBy: true },
            where: eq(campingSites.id, entityId),
          })
        : await db.query.backpacking.findFirst({
            columns: { id: true, status: true, createdBy: true },
            where: eq(backpacking.id, entityId),
          });

  if (
    !entityExists ||
    (entityExists.status !== "approved" &&
      user.role !== "admin" &&
      !(entityExists.status === "pending" && entityExists.createdBy === user.id))
  ) {
    throw error(404, "Entity not found");
  }

  const [{ value: existingCount }] = await db
    .select({ value: count() })
    .from(files)
    .where(
      and(
        eq(files.entityType, entityType),
        eq(files.entityId, entityId),
        eq(files.fileType, fileType)
      )
    );
  if (existingCount >= MAX_FILES_PER_ENTITY) {
    const label = fileType === "image" ? "photos" : "documents";
    throw error(400, `Limit reached. Maximum ${MAX_FILES_PER_ENTITY} ${label} per item.`);
  }

  // Only the listing's owner or an admin chooses its cover photo.
  const isBanner =
    wantsBanner &&
    fileType === "image" &&
    (user.role === "admin" || entityExists.createdBy === user.id);

  // Only an admin records a credit, because it puts links on a public page.
  const credit = user.role === "admin" && fileType === "image" ? parsePhotoCredit(formData) : {};

  // Generate unique path (sanitize filename to prevent path traversal)
  const timestamp = Date.now();
  const safeName = sanitizeFilename(file.name);
  const path = `${entityType}/${entityId}/${fileType}/${timestamp}-${safeName}`;

  // Upload to Vercel Blob
  const { url } = await uploadFile(file, fileType, path);

  // If this is flagged as banner, clear existing banner first
  if (isBanner) {
    await db
      .update(files)
      .set({ isBanner: false })
      .where(
        and(
          eq(files.entityType, entityType),
          eq(files.entityId, entityId),
          eq(files.fileType, "image")
        )
      );
  }

  // Save file record to database
  const [fileRecord] = await db
    .insert(files)
    .values({
      entityType,
      entityId,
      fileType,
      fileUrl: url,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
      uploadedBy: user.id,
      isBanner,
      ...credit,
    })
    .returning();

  return json(fileRecord, { status: 201 });
};
