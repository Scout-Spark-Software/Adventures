import { sql } from "drizzle-orm";
import { aiSubmissions } from "./ai-submissions";
import { check, foreignKey, uniqueIndex, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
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
    submissionId: uuid("submission_id"),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    submittedBy: text("submitted_by"),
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
    foreignKey({ name: "photo_submissions_approved_target_fk",
      columns: [table.submissionId, table.agentId, table.entityType, table.entityId],
      foreignColumns: [aiSubmissions.id, aiSubmissions.agentId, aiSubmissions.entityType, aiSubmissions.approvedEntityId],
    }).onDelete("restrict"),
    uniqueIndex("photo_submissions_agent_key_uq").on(table.agentId, table.idempotencyKey),
    check("photo_submissions_identity_ck", sql.raw("(agent_id IS NULL AND submitted_by IS NOT NULL AND submission_id IS NULL AND idempotency_key IS NULL AND request_hash IS NULL) OR (agent_id IS NOT NULL AND submitted_by IS NULL AND submission_id IS NOT NULL AND idempotency_key IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[0-9a-f]{64}$')")),
    index("photo_submissions_status_idx").on(table.status, table.createdAt),
    index("photo_submissions_target_idx").on(table.entityType, table.entityId),
    index("photo_submissions_agent_idx").on(table.agentId),
  ]
);
