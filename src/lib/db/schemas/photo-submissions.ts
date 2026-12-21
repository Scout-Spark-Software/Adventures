import { index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { aiAgents } from "./ai-agents";
import { fileEntityTypeEnum, statusEnum } from "./enums";
import { files } from "./files";

/** Private staging records only. Never serialize these rows into public listing APIs. */
export const photoSubmissions = pgTable(
  "photo_submissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityType: fileEntityTypeEnum("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    agentId: uuid("agent_id").references(() => aiAgents.id, { onDelete: "restrict" }),
    submittedBy: text("submitted_by").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    checksum: text("checksum").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSize: integer("file_size").notNull(),
    sourceUrl: text("source_url").notNull(),
    license: text("license").notNull(),
    licenseEvidenceUrl: text("license_evidence_url").notNull(),
    creator: text("creator").notNull(),
    rightsHolder: text("rights_holder").notNull(),
    attribution: text("attribution").notNull(),
    verifiedAt: text("verified_at").notNull(),
    status: statusEnum("status").default("pending").notNull(),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    approvedFileId: uuid("approved_file_id").references(() => files.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("photo_submissions_status_idx").on(table.status, table.createdAt),
    index("photo_submissions_target_idx").on(table.entityType, table.entityId),
    index("photo_submissions_agent_idx").on(table.agentId),
  ]
);
