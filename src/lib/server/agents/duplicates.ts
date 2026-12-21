import { sql } from "drizzle-orm";
import { db } from "$lib/db";
import { hikes, campingSites, backpacking, type AiSubmission } from "$lib/db/schemas";

const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;
export const duplicateRadiusMeters = 500;

/** Private moderator suggestions only. Nearby locations can be different trails.
 * Keep both hits visible so a person can distinguish shared trailheads. */
export async function duplicateCandidates(draft: Pick<AiSubmission, "id" | "entityType" | "fields">) {
  const loc = draft.fields.location;
  const point = loc && typeof loc === "object" && !Array.isArray(loc) ? loc : null;
  const lat = typeof point?.latitude === "number" ? point.latitude : null;
  const lng = typeof point?.longitude === "number" ? point.longitude : null;
  const rows = await db.execute(sql`
    WITH candidates AS (
      SELECT l.id, l.name, l.slug, l.status::text AS state, a.city, a.state AS region,
        a.latitude AS lat, a.longitude AS lng
      FROM ${tables[draft.entityType]} l LEFT JOIN addresses a ON l.address_id = a.id
      WHERE l.status IN ('approved', 'pending')
      UNION ALL
      SELECT id, fields->>'name', NULL, 'AI draft', fields #>> '{location,city}', fields #>> '{location,state}',
        CASE WHEN jsonb_typeof(fields #> '{location,latitude}') = 'number'
          THEN (fields #>> '{location,latitude}')::double precision END,
        CASE WHEN jsonb_typeof(fields #> '{location,longitude}') = 'number'
          THEN (fields #>> '{location,longitude}')::double precision END
      FROM ai_submissions
      WHERE operation = 'create' AND status = 'pending' AND entity_type = ${draft.entityType} AND id <> ${draft.id}
    ), scored AS (
      SELECT id, name, slug, state, city, region,
        regexp_replace(lower(name), '[^[:alnum:]]+', '', 'g') =
          regexp_replace(lower(${String(draft.fields.name)}::text), '[^[:alnum:]]+', '', 'g') AS same_name,
        CASE WHEN lat IS NOT NULL AND lng IS NOT NULL AND ${lat}::double precision IS NOT NULL
          AND ${lng}::double precision IS NOT NULL THEN
          12742000 * asin(sqrt(least(1.0, power(sin(radians(lat - ${lat}::double precision)/2), 2)
          + cos(radians(lat)) * cos(radians(${lat}::double precision))
          * power(sin(radians(lng - ${lng}::double precision)/2), 2)))) END AS meters
      FROM candidates
    )
    SELECT * FROM scored WHERE same_name OR meters <= ${duplicateRadiusMeters}
    ORDER BY same_name DESC, meters ASC NULLS LAST, id LIMIT 10
  `);
  return rows.rows.map(row => ({
    id: String(row.id), name: String(row.name), state: String(row.state),
    city: [row.city, row.region].filter(Boolean).join(", "),
    slug: row.slug ? String(row.slug) : null, sameName: row.same_name === true,
    meters: row.meters == null ? null : Math.round(Number(row.meters)),
  }));
}
