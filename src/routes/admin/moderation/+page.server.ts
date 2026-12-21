import type { PageServerLoad } from "./$types";
import { requireModerator } from "$lib/auth/middleware";
import { db } from "$lib/db";
import { auditEvents, photoSubmissions } from "$lib/db/schemas";
import { desc, eq } from "drizzle-orm";
import { photoWorkflowEnabled } from "$lib/server/photo-moderation";
import { getReviewListing } from "$lib/server/review-moderation";

export const load: PageServerLoad = async (event) => {
  requireModerator(event);
  event.setHeaders({ "Cache-Control": "no-store" });
  const res = await event.fetch("/api/moderation?status=pending");
  const queue = res.ok ? await res.json() : [];
  const enabled = photoWorkflowEnabled();
  const rows = enabled ? await db.query.photoSubmissions.findMany({
    where: eq(photoSubmissions.status, "pending"), orderBy: desc(photoSubmissions.createdAt), limit: 100,
    columns: { id: true, entityType: true, entityId: true, sourceUrl: true, license: true,
      licenseEvidenceUrl: true, creator: true, rightsHolder: true, attribution: true, verifiedAt: true, createdAt: true },
  }) : [];
  const photos = await Promise.all(rows.map(async (row) => {
    const listing = await getReviewListing(row.entityType, row.entityId);
    return { ...row, targetName: listing?.name ?? "Missing listing", targetStatus: listing?.status ?? null };
  }));
  const audit = await db.query.auditEvents.findMany({
    columns: { id: true, actorKind: true, action: true, targetType: true, targetId: true, outcome: true, createdAt: true },
    orderBy: desc(auditEvents.createdAt), limit: 50,
  });
  return { queue, photos, audit, photoWorkflowEnabled: enabled, userRole: event.locals.user?.role ?? null };
};
