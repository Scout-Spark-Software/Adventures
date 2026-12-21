import type { PageServerLoad } from "./$types";
import { requireModerator } from "$lib/auth/middleware";
import { db } from "$lib/db";
import { aiSubmissions, auditEvents, photoSubmissions } from "$lib/db/schemas";
import { asc, desc, eq, sql } from "drizzle-orm";
import { photoWorkflowEnabled } from "$lib/server/photo-moderation";
import { getReviewListing } from "$lib/server/review-moderation";

export const load: PageServerLoad = async (event) => {
  requireModerator(event);
  event.setHeaders({ "Cache-Control": "no-store" });
  const res = await event.fetch("/api/moderation?status=pending");
  const queue = res.ok ? await res.json() : [];
  const research = await db.select({
    id: aiSubmissions.id, operation: aiSubmissions.operation, entityType: aiSubmissions.entityType,
    name: sql<string | null>`CASE WHEN operation = 'create' THEN fields->>'name' END`,
    runId: aiSubmissions.runId,
  }).from(aiSubmissions).where(eq(aiSubmissions.status, "pending")).orderBy(asc(aiSubmissions.createdAt)).limit(50);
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
  return { queue, research, photos, audit, photoWorkflowEnabled: enabled, userRole: event.locals.user?.role ?? null };
};
