import { error } from "@sveltejs/kit";
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "$lib/db";
import { aiSubmissions, hikes, campingSites, backpacking } from "$lib/db/schemas";
import { generateUniqueSlug } from "../slug";
import { materializationBlockers, proposalHash, validateProposal, type JsonValue, type Proposal } from "./proposal";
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

/** Only invoked from the WorkOS admin review action. Re-read the stored
 * proposal and lock the exact snapshot shown to the reviewer. */
export async function approveAgentProposal(id: string, reviewer: string, expectedHash: string,
  confirmedSources: boolean, confirmedDuplicateCheck: boolean) {
  if (!confirmedSources) throw error(400, "Check the supporting sources before approval");
  const stored = await db.query.aiSubmissions.findFirst({ where: eq(aiSubmissions.id, id) });
  if (!stored || stored.status !== "pending" || stored.requestHash !== expectedHash) throw error(409, "Proposal changed or is no longer pending");
  if (stored.operation === "create" && !confirmedDuplicateCheck) throw error(400, "Check for duplicates before approval");
  let proposal: Proposal;
  try {
    proposal = validateProposal({ operation: stored.operation, entityType: stored.entityType,
      targetId: stored.targetId, expectedUpdatedAt: stored.expectedUpdatedAt?.toISOString() ?? null,
      runId: stored.runId, idempotencyKey: stored.idempotencyKey, fields: stored.fields, evidence: stored.evidence });
  } catch { throw error(409, "Stored proposal is invalid"); }
  if (await proposalHash(proposal) !== stored.requestHash) throw error(409, "Stored proposal content changed");
  const blockers = materializationBlockers(proposal);
  if (blockers.length) throw error(409, "Missing required verified fields: " + blockers.join(", "));
  const listingId = proposal.targetId ?? crypto.randomUUID();
  const slug = typeof proposal.fields.name === "string"
    ? await generateUniqueSlug(proposal.fields.name, proposal.entityType, proposal.targetId ?? undefined)
    : null;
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
  const references: SQL[] = [];
  for (const [field, tableName, key] of [
    ["features", "feature_types", "name"], ["amenities", "amenity_types", "key"],
    ["facilities", "facility_types", "key"],
  ] as const) {
    const input = proposal.fields[field];
    if (!input || typeof input !== "object") continue;
    const names = Array.isArray(input) ? input : Object.keys(input);
    if (names.length) references.push(sql`AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify(names)}::jsonb) AS item(value)
      WHERE NOT EXISTS (SELECT 1 FROM ${sql.identifier(tableName)} r
        WHERE r.active AND r.${sql.identifier(key)} = item.value FOR SHARE)
    )`);
  }
  const table = tables[proposal.entityType];
  const version = sql`GREATEST(now() AT TIME ZONE 'UTC', updated_at + interval '1 millisecond')`;
  let target = sql`SELECT id FROM locked`;
  let change: SQL | undefined;
  if (proposal.operation === "alter") {
    const field = Object.keys(proposal.fields)[0];
    const snapshot = stored.observedValue;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      snapshot.field !== field || !Object.hasOwn(snapshot, "value")) throw error(409, "Missing original field snapshot");
    const predicate = sql`id = ${listingId} AND status = 'approved'
      AND date_trunc('milliseconds', updated_at) = (${proposal.expectedUpdatedAt}::timestamptz AT TIME ZONE 'UTC')
      AND EXISTS (SELECT 1 FROM locked)`;
    if (field === "location") {
      const old = snapshot.value;
      if (!addressId || !old || typeof old !== "object" || Array.isArray(old) ||
        !Object.hasOwn(old, "addressId") || !Object.hasOwn(old, "location")) throw error(409, "Missing original location");
      target = sql`
        SELECT id FROM ${table} WHERE ${predicate}
          AND address_id IS NOT DISTINCT FROM ${old.addressId}::uuid
          AND (address_id IS NULL OR EXISTS (
            SELECT 1 FROM addresses a WHERE a.id = ${old.addressId}::uuid AND
              jsonb_build_object('address', a.address, 'city', a.city, 'state', a.state, 'country', a.country,
                'postalCode', a.postal_code, 'latitude', a.latitude, 'longitude', a.longitude)
                = ${JSON.stringify(old.location)}::jsonb FOR SHARE
          )) FOR UPDATE
      `;
      change = sql`UPDATE ${table} SET address_id = (SELECT id FROM new_address), updated_at = ${version}
        WHERE id IN (SELECT id FROM target) AND EXISTS (SELECT 1 FROM new_address) RETURNING id, updated_at`;
    } else {
      const allowed: Record<string, string> = columns[proposal.entityType];
      if (!Object.hasOwn(allowed, field)) throw error(400, "Unsupported alteration");
      const column = sql.identifier(field.replace(/[A-Z]/g, c => "_" + c.toLowerCase()));
      const rename = slug ? sql`, slug = ${slug}` : sql``;
      const unit = ["distance", "duration", "elevation"].includes(field)
        ? sql`AND ${sql.identifier(field + "_unit")} IS NOT NULL` : sql``;
      const patch = parameter(proposal.fields[field], allowed[field]);
      const flags = field === "amenities" || field === "facilities";
      if (flags && snapshot.value !== null && (typeof snapshot.value !== "object" || Array.isArray(snapshot.value)))
        throw error(409, "Legacy campground data requires manual review");
      const next = flags
        ? sql`COALESCE(${column}, '{}'::jsonb) || ${patch}` : patch;
      change = sql`UPDATE ${table} SET ${column} = ${next},
        updated_at = ${version}${rename}
        WHERE ${predicate} AND ${column} IS NOT DISTINCT FROM ${parameter(snapshot.value, allowed[field])}
        ${unit} RETURNING id, updated_at`;
    }
  }
  const addressCte = addressId && loc ? sql`
    new_address AS (
      INSERT INTO addresses(id, address, city, state, country, postal_code, latitude, longitude)
      SELECT ${addressId}::uuid, ${loc.address ?? null}::text, ${loc.city ?? null}::text, ${loc.state ?? null}::text,
        ${loc.country ?? null}::text, ${loc.postalCode ?? null}::text,
        ${loc.latitude ?? null}::double precision, ${loc.longitude ?? null}::double precision
      FROM target RETURNING id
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
        AND operation = ${stored.operation} AND entity_type = ${stored.entityType}
        AND target_id IS NOT DISTINCT FROM ${stored.targetId}::uuid
        AND expected_updated_at IS NOT DISTINCT FROM ${stored.expectedUpdatedAt?.toISOString() ?? null}::timestamptz
        AND observed_value IS NOT DISTINCT FROM ${stored.observedValue == null ? null : JSON.stringify(stored.observedValue)}::jsonb
        AND request_hash = ${stored.requestHash}
        AND fields = ${JSON.stringify(stored.fields)}::jsonb AND evidence = ${JSON.stringify(stored.evidence)}::jsonb
      ${sql.join(references, sql` `)}
      FOR UPDATE
    ),
    target AS MATERIALIZED (${target}),
    ${addressCte}
    applied AS (
      ${change ?? sql`INSERT INTO ${table}(id, slug, address_id, status, created_by, ${fields})
      SELECT ${listingId}::uuid, ${slug}, ${addressId ? sql`(SELECT id FROM new_address)` : sql`NULL::uuid`},
        'approved', ${reviewer}, ${values} FROM locked RETURNING id, updated_at`}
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
  if (!result.rows.length) throw error(409, "Proposal, listing or reference options changed. Refresh and check the latest values.");
  return { id, entityId: listingId, status: "approved" as const };
}
