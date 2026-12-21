import { error } from "@sveltejs/kit";
import { and, eq, sql } from "drizzle-orm";
import { db } from "$lib/db";
import { hikes, campingSites, backpacking, aiSubmissions, photoSubmissions } from "$lib/db/schemas";
import { validatePhotoEvidence, type PhotoEvidence } from "./evidence";
import { canonicalJson, type JsonValue } from "./proposal";
import { hasAgentScope, type AgentPrincipal } from "./scopes";
import { eligiblePrincipal } from "./submissions";
import type { AgentEnvironment } from "./credentials";

const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;
type Staged = { storageKey: string; checksum: string; mimeType: string; fileSize: number };

/** Server-side adapter only. The route must bound the file, authenticate, enforce quotas
 * and supply the private staging callback. No URL or storage key comes from the agent. */
export async function submitLinkedPhoto(
  principal: AgentPrincipal, environment: AgentEnvironment, submissionId: string, key: string,
  evidence: PhotoEvidence, file: File, stage: (file: File, evidence: PhotoEvidence) => Promise<Staged>
) {
  if (!hasAgentScope(principal, "photos:submit")) throw error(403, "Insufficient scope");
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(submissionId) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(key) || !file.size || file.size > 10 * 1024 * 1024)
    throw error(400, "Invalid photo submission");
  const problems = validatePhotoEvidence(evidence);
  if (problems.length) throw error(400, problems.join("; "));
  const authorized = eligiblePrincipal(principal, environment, "photos:submit");
  if (!(await db.execute(authorized)).rows.length) throw error(403, "Credential no longer authorized");
  const proposal = await db.query.aiSubmissions.findFirst({
    where: and(eq(aiSubmissions.id, submissionId), eq(aiSubmissions.agentId, principal.agentId), eq(aiSubmissions.status, "approved")),
    columns: { approvedEntityId: true, entityType: true },
  });
  if (!proposal?.approvedEntityId) throw error(404, "Approved proposal not found");
  const digest = async (input: ArrayBuffer) => Array.from(new Uint8Array(
    await crypto.subtle.digest("SHA-256", input)), b => b.toString(16).padStart(2, "0")).join("");
  const bytesHash = await digest(await file.arrayBuffer());
  const hash = await digest(new TextEncoder().encode(canonicalJson({
    submissionId, bytesHash, evidence: evidence as unknown as JsonValue,
  })).buffer);
  const prior = () => db.query.photoSubmissions.findFirst({
    where: and(eq(photoSubmissions.agentId, principal.agentId), eq(photoSubmissions.idempotencyKey, key)),
    columns: { id: true, status: true, requestHash: true },
  });
  const receipt = (row: NonNullable<Awaited<ReturnType<typeof prior>>>) => {
    if (row.requestHash !== hash) throw error(409, "Photo idempotency key conflict");
    return { id: row.id, status: row.status };
  };
  const existing = await prior();
  if (existing) return receipt(existing);
  const staged = await stage(file, evidence);
  if (staged.mimeType !== "image/webp" || !/^pending\/[a-f0-9-]{36}$/.test(staged.storageKey)) throw error(503, "Invalid staging result");
  await db.execute(sql`
    WITH authorized AS MATERIALIZED (${authorized}), inserted AS (
      INSERT INTO photo_submissions(entity_type, entity_id, agent_id, submission_id, idempotency_key, request_hash,
        storage_key, checksum, mime_type, file_size, source_url, license, license_evidence_url, creator, rights_holder,
        attribution, verified_at)
      SELECT p.entity_type, l.id, p.agent_id, p.id, ${key}, ${hash}, ${staged.storageKey}, ${staged.checksum},
        ${staged.mimeType}, ${staged.fileSize}, ${evidence.sourceUrl}, ${evidence.license}, ${evidence.licenseEvidenceUrl},
        ${evidence.creator}, ${evidence.rightsHolder}, ${evidence.attribution}, ${evidence.verifiedAt}
      FROM ai_submissions p JOIN authorized a ON a.id = p.agent_id
      JOIN ${tables[proposal.entityType]} l ON l.id = p.approved_entity_id
      WHERE p.id = ${submissionId} AND p.entity_type = ${proposal.entityType} AND p.status = 'approved' AND l.status = 'approved'
      ON CONFLICT (agent_id, idempotency_key) DO NOTHING RETURNING id
    )
    INSERT INTO audit_events(actor_kind, actor_id, credential_id, action, target_type, target_id, outcome)
    SELECT 'agent', ${principal.agentId}, ${principal.credentialId}::uuid, 'photo.submit', 'photo_submission', id, 'succeeded'
    FROM inserted
  `);
  const row = await prior();
  if (!row) throw error(409, "Photo target or authorization changed");
  return receipt(row);
}
