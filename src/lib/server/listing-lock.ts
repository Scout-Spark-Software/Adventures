import { sql } from "drizzle-orm";
import { db } from "$lib/db";

/**
 * Holds back other work on one listing until the transaction ends, so use it as the first
 * statement of a batch. Row locks cannot cover rows that do not exist yet, such as a suggested
 * edit being submitted while its listing is deleted.
 */
export const lockListing = (id: string) =>
  db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id.toLowerCase()}, 0))`);
