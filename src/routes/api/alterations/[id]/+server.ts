import { json, error } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { db } from "$lib/db";
import { alterations } from "$lib/db/schemas";
import { eq, sql } from "drizzle-orm";
import { requireAuth, requireModerator } from "$lib/auth/middleware";
import { isReviewStatus } from "$lib/server/alteration-values";
import { reviewAlteration } from "$lib/server/review-moderation";
import { isValidUuid } from "$lib/utils/uuid";

export const GET: RequestHandler = async (event) => {
  const user = requireAuth(event);
  if (!isValidUuid(event.params.id)) throw error(400, "Invalid alteration ID");

  const alteration = await db.query.alterations.findFirst({
    where: eq(alterations.id, event.params.id),
  });

  if (!alteration || (user.role !== "admin" && alteration.submittedBy !== user.id)) {
    throw error(404, "Alteration not found");
  }

  return json(alteration, { headers: { "Cache-Control": "no-store" } });
};

export const PUT: RequestHandler = async (event) => {
  const user = requireModerator(event);
  if (!isValidUuid(event.params.id)) throw error(400, "Invalid alteration ID");
  const body = await event.request.json().catch(() => null);
  if (!body || !isReviewStatus(body.status) || (body.apply !== undefined && body.apply !== true)) {
    throw error(400, "Invalid review decision");
  }
  // Approval always applies the proposed change, on both moderation endpoints.
  const revised = await reviewAlteration(event.params.id, body.status, user.id);
  return json(revised, { headers: { "Cache-Control": "no-store" } });
};

export const DELETE: RequestHandler = async (event) => {
  const user = requireAuth(event);
  if (!isValidUuid(event.params.id)) throw error(400, "Invalid alteration ID");
  // Withdraw only pending proposals. Reviewed alteration history is preserved.
  const result = await db.execute(sql`
    WITH locked_queue AS MATERIALIZED (
      SELECT id FROM moderation_queue
      WHERE entity_type = 'alteration' AND entity_id = ${event.params.id} AND status = 'pending'
      ORDER BY id FOR UPDATE
    ),
    removed AS (
      DELETE FROM alterations WHERE id = ${event.params.id} AND status = 'pending'
        AND (${user.role === "admin"} OR submitted_by = ${user.id})
        AND EXISTS (SELECT 1 FROM locked_queue)
      RETURNING id
    ),
    removed_queue AS (
      DELETE FROM moderation_queue WHERE id IN (SELECT id FROM locked_queue)
        AND EXISTS (SELECT 1 FROM removed) RETURNING id
    )
    INSERT INTO audit_events (actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${user.id}, 'alteration.withdraw', 'alteration', ${event.params.id}::uuid,
      'succeeded', '{}'::jsonb FROM removed_queue LIMIT 1 RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Alteration cannot be withdrawn");
  return json({ success: true });
};

