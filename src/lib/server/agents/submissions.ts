import { error } from "@sveltejs/kit";
import { and, eq, sql } from "drizzle-orm";
import { db } from "$lib/db";
import { aiSubmissions, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { getReviewListing, getLocationSnapshot } from "../review-moderation";
import { hasAgentScope, type AgentPrincipal, type AgentScope } from "./scopes";
import type { AgentEnvironment } from "./credentials";
import { materializationBlockers, proposalHash, validateProposal, type JsonValue, type Proposal } from "./proposal";

const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;

/** These functions are internal only. No agent endpoint calls them until Phase 4
 * has per-request authentication, durable quota enforcement and body limits.
 * The principal and environment must originate from trusted authentication. */
function requiredScope(proposal: Proposal): AgentScope {
  return proposal.operation === "create" ? "listings:submit" : "alterations:submit";
}

function receipt(row: Pick<typeof aiSubmissions.$inferSelect, "id" | "status" | "requestHash" | "createdAt">, hash: string, replayed: boolean) {
  if (row.requestHash !== hash) throw error(409, "Idempotency key was already used for a different request");
  return { id: row.id, status: row.status, createdAt: row.createdAt, replayed };
}

async function priorSubmission(agentId: string, key: string) {
  return db.query.aiSubmissions.findFirst({
    where: and(eq(aiSubmissions.agentId, agentId), eq(aiSubmissions.idempotencyKey, key)),
    columns: { id: true, status: true, requestHash: true, createdAt: true },
  });
}

export function eligiblePrincipal(principal: AgentPrincipal, environment: AgentEnvironment, scope: AgentScope) {
  return sql`
    SELECT a.id FROM ai_agents a
    JOIN ai_agent_tokens t ON t.agent_id = a.id
    WHERE a.id = ${principal.agentId} AND t.id = ${principal.credentialId}
      AND a.enabled AND t.revoked_at IS NULL AND t.expires_at > now()
      AND t.environment = ${environment}
      AND ${scope} = ANY(a.scopes) AND ${scope} = ANY(t.scopes)
    FOR SHARE OF a, t
  `;
}

export async function submitAgentProposal(principal: AgentPrincipal, environment: AgentEnvironment, input: unknown) {
  let proposal: Proposal;
  try { proposal = validateProposal(input); }
  catch (cause) { throw error(400, cause instanceof Error ? cause.message : "Invalid proposal"); }
  const scope = requiredScope(proposal);
  if (!hasAgentScope(principal, scope)) throw error(403, "Insufficient agent scope");
  const eligibility = await db.execute(eligiblePrincipal(principal, environment, scope));
  if (!eligibility.rows.length) throw error(403, "Credential no longer authorized");
  const hash = await proposalHash(proposal);
  // Exact retries must succeed even if the original target was subsequently
  // changed or deleted. Never query another agent's idempotency history.
  const existing = await priorSubmission(principal.agentId, proposal.idempotencyKey);
  if (existing) return { ...receipt(existing, hash, true), materializationBlockers: materializationBlockers(proposal) };

  let observed: JsonValue = null;
  let targetGate = sql`SELECT 1 AS ok FROM authorized`;
  if (proposal.operation === "alter") {
    const target = await getReviewListing(proposal.entityType, proposal.targetId);
    if (!target || target.status !== "approved") throw error(404, "Listing not found");
    if (target.updatedAt.toISOString() !== proposal.expectedUpdatedAt) throw error(409, "Listing version changed; refresh before submitting");
    const field = Object.keys(proposal.fields)[0];
    if (field === "location") {
      const snapshot = await getLocationSnapshot(target.addressId);
      observed = { field, value: snapshot as unknown as JsonValue };
      targetGate = sql`
        SELECT 1 AS ok FROM ${tables[proposal.entityType]}
        WHERE id = ${proposal.targetId} AND status = 'approved'
          AND date_trunc('milliseconds', updated_at) = (${proposal.expectedUpdatedAt}::timestamptz AT TIME ZONE 'UTC')
          AND address_id IS NOT DISTINCT FROM ${snapshot.addressId}::uuid
          AND EXISTS (SELECT 1 FROM authorized) FOR SHARE
      `;
    } else {
      const raw = (target as unknown as Record<string, JsonValue>)[field];
      observed = { field, value: raw ?? null };
      const column = sql.identifier(field.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase()));
      targetGate = sql`
        SELECT 1 AS ok FROM ${tables[proposal.entityType]}
        WHERE id = ${proposal.targetId} AND status = 'approved'
          AND date_trunc('milliseconds', updated_at) = (${proposal.expectedUpdatedAt}::timestamptz AT TIME ZONE 'UTC')
          AND COALESCE(to_jsonb(${column}), 'null'::jsonb) = ${JSON.stringify(raw ?? null)}::jsonb
          AND EXISTS (SELECT 1 FROM authorized) FOR SHARE
      `;
      // Neon numeric columns are strings in JS but JSON numbers in Postgres.
      if (typeof raw === "string" && ["distance", "duration", "elevation", "costPerNight", "baseFee"].includes(field)) {
        targetGate = sql`
          SELECT 1 AS ok FROM ${tables[proposal.entityType]}
          WHERE id = ${proposal.targetId} AND status = 'approved'
            AND date_trunc('milliseconds', updated_at) = (${proposal.expectedUpdatedAt}::timestamptz AT TIME ZONE 'UTC')
            AND ${column} IS NOT DISTINCT FROM ${raw}::numeric
            AND EXISTS (SELECT 1 FROM authorized) FOR SHARE
        `;
      }
    }
  }
  const id = crypto.randomUUID();
  // The DB unique index arbitrates concurrent requests; only the successful
  // insertion creates the audit row. No mutation of public listings is possible here.
  const result = await db.execute(sql`
    WITH authorized AS MATERIALIZED (${eligiblePrincipal(principal, environment, scope)}),
    eligible_target AS MATERIALIZED (${targetGate}),
    inserted AS (
      INSERT INTO ai_submissions(id, agent_id, credential_id, run_id, operation, entity_type,
        target_id, expected_updated_at, observed_value, fields, evidence, idempotency_key, request_hash)
      SELECT ${id}::uuid, ${principal.agentId}::uuid, ${principal.credentialId}::uuid,
        ${proposal.runId}, ${proposal.operation}::ai_submission_operation, ${proposal.entityType}::file_entity_type,
        ${proposal.targetId}::uuid, ${proposal.expectedUpdatedAt}::timestamptz,
        ${observed === null ? null : JSON.stringify(observed)}::jsonb, ${JSON.stringify(proposal.fields)}::jsonb,
        ${JSON.stringify(proposal.evidence)}::jsonb, ${proposal.idempotencyKey}, ${hash}
      FROM eligible_target
      ON CONFLICT (agent_id, idempotency_key) DO NOTHING RETURNING id
    )
    INSERT INTO audit_events(actor_kind, actor_id, credential_id, action, target_type, target_id, outcome, metadata)
    SELECT 'agent', ${principal.agentId}, ${principal.credentialId}::uuid, 'agent.proposal.submit',
      'ai_submission', id, 'succeeded', jsonb_build_object('operation', ${proposal.operation}::text, 'entityType', ${proposal.entityType}::text)
    FROM inserted RETURNING id
  `);
  // A concurrent exact retry sees the winning insert in a new statement.
  const saved = await priorSubmission(principal.agentId, proposal.idempotencyKey);
  if (!saved) throw error(409, "Credential or target changed; refresh before submitting");
  return { ...receipt(saved, hash, !result.rows.length), materializationBlockers: materializationBlockers(proposal) };
}

/** Only the submitting agent's bounded status projection. No raw credential, evidence
 * excerpts or reviewer identity in this machine-readable receipt. */
export async function getAgentSubmission(principal: AgentPrincipal, id: string) {
  if (!hasAgentScope(principal, "submissions:read")) throw error(403, "Insufficient agent scope");
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw error(404, "Submission not found");
  const row = await db.query.aiSubmissions.findFirst({
    where: and(eq(aiSubmissions.id, id), eq(aiSubmissions.agentId, principal.agentId)),
    columns: { id: true, operation: true, entityType: true, targetId: true, status: true, runId: true,
      approvedEntityId: true, rejectionReason: true, createdAt: true, reviewedAt: true },
  });
  if (!row) throw error(404, "Submission not found");
  return row;
}

/** Internal human-only review operation. The admin action requires an authenticated
 * WorkOS administrator and CSRF protection. Never accept a reviewer ID from a request body. */
export async function rejectAgentProposal(id: string, reviewer: string, reason: string) {
  if (!reason.trim() || reason.length > 1000) throw error(400, "Rejection reason required");
  const result = await db.execute(sql`
    WITH reviewed AS (
      UPDATE ai_submissions SET status = 'rejected', reviewed_by = ${reviewer}, reviewed_at = now(), rejection_reason = ${reason.trim()}
      WHERE id = ${id}::uuid AND status = 'pending' RETURNING id
    )
    INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${reviewer}, 'agent.proposal.reject', 'ai_submission', id, 'succeeded', '{}'::jsonb
    FROM reviewed RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Proposal is missing or no longer pending");
}
