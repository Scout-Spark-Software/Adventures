import { error } from "@sveltejs/kit";
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "$lib/db";
import { aiSubmissions, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { generateUniqueSlug } from "../slug";
import { materializationBlockers, proposalHash, validateProposal, type JsonValue } from "./proposal";
import { planApprovedSources } from "./provenance";

// Static column types; never use user strings as identifiers or SQL type names.
const hikeColumns = {
  name: "text", description: "text", difficulty: "difficulty", distance: "numeric",
  distanceUnit: "distance_unit", duration: "numeric", durationUnit: "duration_unit",
  elevation: "numeric", elevationUnit: "elevation_unit", trailType: "trail_type",
  features: "jsonb", dogFriendly: "boolean", permitsRequired: "text", bestSeason: "jsonb",
  waterSources: "boolean", parkingInfo: "text",
};
const columns = {
  hike: hikeColumns,
  camping_site: {
    name: "text", description: "text", capacity: "text", amenities: "jsonb", facilities: "jsonb",
    reservationInfo: "text", costPerNight: "numeric", baseFee: "numeric", operatingSeasonStart: "text",
    operatingSeasonEnd: "text", petPolicy: "pet_policy", reservationRequired: "boolean",
    siteType: "site_type", firePolicy: "fire_policy",
  },
  backpacking: {
    ...hikeColumns, numberOfDays: "integer", numberOfNights: "integer", campingStyle: "camping_style",
    resupplyPoints: "jsonb", waterAvailability: "text", waypoints: "jsonb",
  },
};
const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;

function parameter(value: JsonValue, type: string): SQL {
  const param = type === "jsonb" && value !== null ? JSON.stringify(value) : value;
  return sql`${param}::${sql.raw(type)}`;
}

/** INTERNAL ONLY; Phase 4 will add the human-only authenticated review route.
 * Reviewer is the WorkOS moderator who materializes the listing (never an agent ID).
 * Do not invoke until PostgreSQL integration, UI source confirmation, and the
 * public attribution projection distinguishing agent research are verified. */
export async function approveNewAgentProposal(id: string, reviewer: string, confirmedSources: boolean, confirmedDuplicateCheck: boolean) {
  if (!confirmedSources || !confirmedDuplicateCheck) throw error(400, "Confirm sources and duplicate check");
  const stored = await db.query.aiSubmissions.findFirst({ where: eq(aiSubmissions.id, id) });
  if (!stored || stored.status !== "pending" || stored.operation !== "create") throw error(409, "New listing proposal is not pending");
  let proposal;
  try {
    proposal = validateProposal({ operation: stored.operation, entityType: stored.entityType,
      runId: stored.runId, idempotencyKey: stored.idempotencyKey, fields: stored.fields, evidence: stored.evidence });
  } catch { throw error(409, "Stored proposal is invalid"); }
  if (await proposalHash(proposal) !== stored.requestHash) throw error(409, "Stored proposal content changed");
  const blockers = materializationBlockers(proposal);
  if (blockers.length) throw error(409, "Missing required verified fields: " + blockers.join(", "));
  const listingId = crypto.randomUUID();
  const slug = await generateUniqueSlug(String(proposal.fields.name), proposal.entityType);
  const sourcePlans = planApprovedSources(proposal);
  const sources = sourcePlans.map(({ claims: _claims, ...source }) => ({
    id: crypto.randomUUID(), ...source,
  }));
  const mappings = sourcePlans.flatMap((source, i) => source.claims.map(claim => ({
    sourceId: sources[i].id, ...claim,
  })));
  const location = proposal.fields.location;
  const loc = location && typeof location === "object" && !Array.isArray(location) ? location : null;
  const addressId = loc && Object.values(loc).some(v => v !== null) ? crypto.randomUUID() : null;
  const addressCte = addressId && loc ? sql`
    new_address AS (
      INSERT INTO addresses(id, address, city, state, country, postal_code, latitude, longitude)
      SELECT ${addressId}::uuid, ${loc.address ?? null}::text, ${loc.city ?? null}::text, ${loc.state ?? null}::text,
        ${loc.country ?? null}::text, ${loc.postalCode ?? null}::text,
        ${loc.latitude ?? null}::double precision, ${loc.longitude ?? null}::double precision
      FROM locked RETURNING id
    ),
  ` : sql``;
  const entries = Object.entries(columns[proposal.entityType]);
  const fields = sql.join(entries.map(([key]) => sql.identifier(key.replace(/[A-Z]/g, c => "_" + c.toLowerCase()))), sql`, `);
  // Include even nullable absent columns: legacy default false/miles/etc must
  // not manufacture facts that did not exist in the verified draft.
  const values = sql.join(entries.map(([key, type]) => parameter(proposal.fields[key] ?? null, type)), sql`, `);
  const result = await db.execute(sql`
    WITH locked AS MATERIALIZED (
      SELECT id FROM ai_submissions WHERE id = ${id} AND status = 'pending'
        AND operation = 'create' AND request_hash = ${stored.requestHash}
        AND fields = ${JSON.stringify(stored.fields)}::jsonb AND evidence = ${JSON.stringify(stored.evidence)}::jsonb
      FOR UPDATE
    ),
    ${addressCte}
    applied AS (
      INSERT INTO ${tables[proposal.entityType]}(id, slug, address_id, status, created_by, ${fields})
      SELECT ${listingId}::uuid, ${slug}, ${addressId ? sql`(SELECT id FROM new_address)` : sql`NULL::uuid`},
        'approved', ${reviewer}, ${values} FROM locked RETURNING id, updated_at
    ),
    reviewed AS (
      UPDATE ai_submissions SET status = 'approved', reviewed_by = ${reviewer}, reviewed_at = now(),
        approved_entity_id = (SELECT id FROM applied)
      WHERE id IN (SELECT id FROM locked) AND EXISTS (SELECT 1 FROM applied) RETURNING id
    ),
    source_rows AS (
      INSERT INTO listing_sources(id, submission_id, ordinal, url, organization, page_title, verified_date, excerpt, reviewed_by)
      SELECT s.id, reviewed.id, s.ordinal, s.url, s.organization, s."pageTitle", s."verifiedDate", s.excerpt, ${reviewer}
      FROM reviewed CROSS JOIN jsonb_to_recordset(${JSON.stringify(sources)}::jsonb)
        AS s(id uuid, ordinal integer, url text, organization text, "pageTitle" text, "verifiedDate" text, excerpt text)
      RETURNING id
    ),
    mapped AS (
      INSERT INTO listing_field_sources(source_id, entity_type, entity_id, field_path, observed_value, listing_version)
      SELECT s.id, ${proposal.entityType}::file_entity_type, applied.id, m."fieldPath", m."observedValue",
        applied.updated_at AT TIME ZONE 'UTC'
      FROM jsonb_to_recordset(${JSON.stringify(mappings)}::jsonb)
        AS m("sourceId" uuid, "fieldPath" text, "observedValue" jsonb)
      JOIN source_rows s ON s.id = m."sourceId" CROSS JOIN applied
      RETURNING id
    )
    INSERT INTO audit_events(actor_kind, actor_id, action, target_type, target_id, outcome, metadata)
    SELECT 'human', ${reviewer}, 'agent.proposal.approve', 'ai_submission', reviewed.id, 'succeeded',
       jsonb_build_object('entityId', applied.id, 'entityType', ${proposal.entityType}::text,
         'sourceMappings', (SELECT count(*) FROM mapped))
    FROM reviewed CROSS JOIN applied RETURNING id
  `);
  if (!result.rows.length) throw error(409, "Proposal already reviewed or changed");
  return { id, entityId: listingId, status: "approved" as const };
}
