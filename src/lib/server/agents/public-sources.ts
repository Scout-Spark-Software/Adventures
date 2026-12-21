import { isEvidenceUrl } from "./evidence";
import { sql } from "drizzle-orm";
import { db } from "$lib/db";
import { hikes, campingSites, backpacking } from "$lib/db/schemas";
import type { ListingType } from "../alteration-values";

const tables = { hike: hikes, camping_site: campingSites, backpacking } as const;

export interface PublicFieldSource {
  url: string;
  organization: string;
  pageTitle: string;
  verifiedDate: string;
  fields: string[];
}

/** Public detail page projection. Return only approved evidence
 * for the exact current listing version and value. No excerpts, agent IDs, review
 * identities, private proposal data, or historical sources presented as current. */
export async function getPublicFieldSources(type: ListingType, id: string, displayedVersion?: string): Promise<PublicFieldSource[]> {
  const table = tables[type];
  const result = await db.execute(sql`
    SELECT s.url, s.organization, s.page_title, s.verified_date,
      array_agg(DISTINCT f.field_path ORDER BY f.field_path) AS fields
    FROM ${table} AS listing
    LEFT JOIN addresses a ON a.id = listing.address_id
    JOIN listing_field_sources f ON f.entity_type = ${type} AND f.entity_id = listing.id
    JOIN listing_sources s ON s.id = f.source_id
    JOIN ai_submissions p ON p.id = s.submission_id
    WHERE listing.id = ${id}::uuid AND listing.status = 'approved'
      AND (${displayedVersion ?? null}::timestamptz IS NULL OR
        date_trunc('milliseconds', listing.updated_at) = (${displayedVersion ?? null}::timestamptz AT TIME ZONE 'UTC'))
      AND p.status = 'approved' AND p.entity_type = ${type} AND p.approved_entity_id = listing.id
      AND f.listing_version = (listing.updated_at AT TIME ZONE 'UTC')
      AND f.observed_value = CASE
        WHEN split_part(f.field_path, '.', 1) IN ('amenities','facilities')
          THEN to_jsonb(listing) #> string_to_array(f.field_path, '.')
        WHEN f.field_path LIKE 'location.%' THEN
          to_jsonb(a) -> lower(regexp_replace(substring(f.field_path FROM 10), '([A-Z])', '_\\1', 'g'))
        ELSE to_jsonb(listing) -> lower(regexp_replace(f.field_path, '([A-Z])', '_\\1', 'g'))
      END
    GROUP BY s.id, s.url, s.organization, s.page_title, s.verified_date
    ORDER BY s.verified_date DESC, s.id LIMIT 100
  `);
  return result.rows.filter(row => isEvidenceUrl(row.url) && Array.isArray(row.fields)).map(row => ({
    url: String(row.url), organization: String(row.organization), pageTitle: String(row.page_title),
    verifiedDate: String(row.verified_date), fields: row.fields as string[],
  }));
}
