import { error } from "@sveltejs/kit";
import { env } from "$env/dynamic/private";
import { and, eq, sql } from "drizzle-orm";
import { db } from "$lib/db";
import { auditEvents, files, photoSubmissions, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { validatePhotoEvidence, type PhotoEvidence } from "$lib/server/agents/evidence";
import { stageLicensedPhoto, readStagedPhoto } from "$lib/storage/blob";
import { normalizePhoto, type PhotoDecoder } from "./licensed-photo-format";
import { getReviewListing } from "./review-moderation";
import type { ListingType } from "./alteration-values";

const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;
export const photoWorkflowEnabled = () => env.LICENSED_PHOTO_WORKFLOW_ENABLED === "true";

function requireEnabled() {
  if (!photoWorkflowEnabled()) throw error(503, "Licensed photo workflow is not enabled");
}

export async function submitLicensedPhoto(input: {
  entityType: ListingType; entityId: string; file: File; evidence: unknown;
  user: { id: string; role: string }; decoder?: PhotoDecoder;
}) {
  requireEnabled();
  if (!input.decoder) throw error(503, "Photo decoder unavailable");
  const problems = validatePhotoEvidence(input.evidence);
  if (problems.length) throw error(400, problems.join("; "));
  const evidence = input.evidence as PhotoEvidence;
  const listing = await getReviewListing(input.entityType, input.entityId);
  if (!listing || !(listing.status === "approved" ||
    (listing.status === "pending" && (listing.createdBy === input.user.id || input.user.role === "admin")))) {
    throw error(404, "Listing not found");
  }
  // Bound expensive operations; durable per-agent quotas are required before machine access.
  const pending = await db.query.photoSubmissions.findMany({
    columns: { id: true }, where: and(eq(photoSubmissions.submittedBy, input.user.id), eq(photoSubmissions.status, "pending")), limit: 12,
  });
  if (pending.length >= 12) throw error(429, "Too many photos pending review");
  let normalized: File;
  try { normalized = await normalizePhoto(input.file, input.decoder); }
  catch { throw error(400, "Photo could not be safely decoded"); }
  const staged = await stageLicensedPhoto(normalized, evidence);
  const id = crypto.randomUUID();
  // Whitelist all metadata. Never spread untrusted input into database rows.
  // If persistence fails, retain the private orphan for reconciliation; do not expose its key.
  await db.batch([
    db.insert(photoSubmissions).values({
      id, entityType: input.entityType, entityId: input.entityId, submittedBy: input.user.id, ...staged,
      sourceUrl: evidence.sourceUrl, license: evidence.license, licenseEvidenceUrl: evidence.licenseEvidenceUrl,
      creator: evidence.creator, rightsHolder: evidence.rightsHolder, attribution: evidence.attribution,
      verifiedAt: evidence.verifiedAt,
    }),
    db.insert(auditEvents).values({
      actorKind: "human", actorId: input.user.id, action: "photo.submit", targetType: "photo_submission",
      targetId: id, outcome: "succeeded", metadata: { entityType: input.entityType, entityId: input.entityId },
    }),
  ]);
  return { id, status: "pending" as const };
}

export async function reviewLicensedPhoto(id: string, reviewer: string, decision: "approved" | "rejected",
  reason: string, confirmedRights: boolean, origin: string) {
  requireEnabled();
  const photo = await db.query.photoSubmissions.findFirst({ where: eq(photoSubmissions.id, id) });
  if (!photo || photo.status !== "pending") throw error(409, "Photo is no longer pending");
  if (decision === "rejected") {
    if (!reason.trim() || reason.length > 1000) throw error(400, "A rejection reason is required");
    const result = await db.execute(sql`
      WITH reviewed AS (
        UPDATE photo_submissions SET status = 'rejected', reviewed_by = ${reviewer}, reviewed_at = now(), rejection_reason = ${reason}
        WHERE id = ${id} AND status = 'pending' RETURNING id
      )
      INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
      SELECT 'human', ${reviewer}, 'photo.reject', 'photo_submission', id, 'succeeded', '{}'::jsonb FROM reviewed RETURNING id
    `);
    if (!result.rows.length) throw error(409, "Photo is no longer pending");
    return;
  }
  if (!confirmedRights || validatePhotoEvidence(photo).length) throw error(400, "Verify the source and reuse rights before approval");
  const listing = await getReviewListing(photo.entityType, photo.entityId);
  if (!listing || listing.status !== "approved") throw error(409, "Approve the parent listing first");
  // Check that the exact reviewed bytes still exist, before committing approval.
  await readStagedPhoto(photo.storageKey, photo.checksum, photo.fileSize);
  const fileId = crypto.randomUUID();
  const licenseUrl = photo.license === "CC-BY-4.0" ? "https://creativecommons.org/licenses/by/4.0/" :
    photo.license === "CC0-1.0" ? "https://creativecommons.org/publicdomain/zero/1.0/" : photo.licenseEvidenceUrl;
  const url = new URL('/api/licensed-photos/' + id + '/image', origin).href;
  // Serialize photo approvals by updating the parent version. If a competing
  // review changes it, retry from fresh state. No external public writes:
  // the serving endpoint checks the committed status, file row and parent.
  const result = await db.execute(sql`
    WITH locked_photo AS MATERIALIZED (
      SELECT id FROM photo_submissions WHERE id = ${id} AND status = 'pending' FOR UPDATE
    ),
    parent AS (
      UPDATE ${tables[photo.entityType]} SET updated_at = GREATEST(now() AT TIME ZONE 'UTC', updated_at + interval '1 millisecond')
      WHERE id = ${photo.entityId} AND status = 'approved'
        AND date_trunc('milliseconds', updated_at) = (${listing.updatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND EXISTS (SELECT 1 FROM locked_photo)
        AND (SELECT count(*) FROM files WHERE entity_type = ${photo.entityType} AND entity_id = ${photo.entityId} AND file_type = 'image') < 6
      RETURNING id
    ),
    added AS (
      INSERT INTO files(id, entity_type, entity_id, file_type, file_url, file_name, file_size, mime_type, uploaded_by, is_banner,
        photo_attribution, photo_source_url, photo_license, photo_license_url)
      SELECT ${fileId}::uuid, ${photo.entityType}::file_entity_type, id, 'image', ${url}, 'Reviewed photo.webp', ${photo.fileSize}, 'image/webp',
        ${reviewer}, false, ${photo.creator + " · " + photo.attribution + " (resized/re-encoded)"}, ${photo.sourceUrl}, ${photo.license}, ${licenseUrl}
      FROM parent RETURNING id
    ),
    reviewed AS (
      UPDATE photo_submissions SET status = 'approved', reviewed_by = ${reviewer}, reviewed_at = now(), approved_file_id = (SELECT id FROM added)
      WHERE id IN (SELECT id FROM locked_photo) AND EXISTS (SELECT 1 FROM added) RETURNING id
    )
    INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${reviewer}, 'photo.approve', 'photo_submission', id, 'succeeded', '{}'::jsonb FROM reviewed RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Photo, parent or gallery changed; refresh and retry");
}

export async function readLicensedPhoto(id: string, admin: boolean) {
  const photo = await db.query.photoSubmissions.findFirst({ where: eq(photoSubmissions.id, id) });
  if (!photo || photo.mimeType !== "image/webp" || photo.status === "rejected") throw error(404, "Photo not found");
  if (!admin || photo.status === "approved") {
    if (photo.status !== "approved" || !photo.approvedFileId) throw error(404, "Photo not found");
    const file = await db.query.files.findFirst({ where: and(eq(files.id, photo.approvedFileId),
      eq(files.entityId, photo.entityId), eq(files.entityType, photo.entityType)) });
    const target = await getReviewListing(photo.entityType, photo.entityId);
    if (!file || target?.status !== "approved") throw error(404, "Photo not found");
  }
  return new Response(await readStagedPhoto(photo.storageKey, photo.checksum, photo.fileSize), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** Agent photos always pass through the same decoder and staging bucket as member photos. */
export async function stageAgentPhoto(file: File, evidence: PhotoEvidence, decoder: PhotoDecoder) {
  requireEnabled();
  if (!decoder) throw error(503, "Photo decoder unavailable");
  return stageLicensedPhoto(await normalizePhoto(file, decoder), evidence);
}
