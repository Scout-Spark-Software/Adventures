import { sql } from "drizzle-orm";
import { db } from "$lib/db";
import { backpacking, campingSites, hikes } from "$lib/db/schemas";
import type { ListingType } from "./alteration-values";

const listings = {
  hike: { table: hikes, alterationColumn: sql.identifier("hike_id") },
  camping_site: { table: campingSites, alterationColumn: sql.identifier("camping_site_id") },
  backpacking: { table: backpacking, alterationColumn: sql.identifier("backpacking_id") },
} as const;

/**
 * Removes a listing with its suggested edits, queue entries and file records, all or nothing.
 * Returns the URLs of its stored files, for the caller to delete once the records are gone.
 */
export async function deleteListingRecords(type: ListingType, id: string): Promise<string[]> {
  const { table, alterationColumn } = listings[type];
  // One statement, so foreign keys are checked only after every delete has happened.
  const result = await db.execute(sql`
    WITH removed_alterations AS (
      DELETE FROM alterations WHERE ${alterationColumn} = ${id} RETURNING id
    ),
    removed_queue AS (
      DELETE FROM moderation_queue
      WHERE (entity_type = ${type} AND entity_id = ${id})
        OR (entity_type = 'alteration' AND entity_id IN (SELECT id FROM removed_alterations))
    ),
    removed_listing AS (
      DELETE FROM ${table} WHERE id = ${id}
    ),
    removed_files AS (
      DELETE FROM files WHERE entity_type = ${type} AND entity_id = ${id} RETURNING file_url
    )
    SELECT file_url FROM removed_files
  `);
  return (result.rows as { file_url: string }[]).map((row) => row.file_url);
}
