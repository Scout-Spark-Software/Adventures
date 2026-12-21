import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { aiAgents, aiAgentTokens } from "./ai-agents";
import { fileEntityTypeEnum, statusEnum } from "./enums";
import type { FieldEvidence } from "../../server/agents/evidence";
import type { JsonValue, ProposalFields } from "../../server/agents/proposal";

export const aiSubmissionOperation = pgEnum("ai_submission_operation", ["create", "alter"]);

/** An AI draft is not a listing, alteration, or legacy moderation queue item.
 * Human review must explicitly materialize it; incomplete drafts cannot publish. */
export const aiSubmissions = pgTable("ai_submissions", {
  id: uuid("id").defaultRandom().primaryKey(),
  agentId: uuid("agent_id").notNull().references(() => aiAgents.id, { onDelete: "restrict" }),
  credentialId: uuid("credential_id").notNull().references(() => aiAgentTokens.id, { onDelete: "restrict" }),
  runId: text("run_id").notNull(),
  operation: aiSubmissionOperation("operation").notNull(),
  entityType: fileEntityTypeEnum("entity_type").notNull(),
  targetId: uuid("target_id"),
  expectedUpdatedAt: timestamp("expected_updated_at", { withTimezone: true }),
  observedValue: jsonb("observed_value").$type<JsonValue>(),
  fields: jsonb("fields").$type<ProposalFields>().notNull(),
  evidence: jsonb("evidence").$type<FieldEvidence[]>().notNull(),
  status: statusEnum("status").default("pending").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  requestHash: text("request_hash").notNull(),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  rejectionReason: text("rejection_reason"),
  approvedEntityId: uuid("approved_entity_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  foreignKey({ name: "ai_submissions_agent_token_fk", columns: [t.agentId, t.credentialId], foreignColumns: [aiAgentTokens.agentId, aiAgentTokens.id] }).onDelete("restrict"),
  check("ai_submissions_key_ck", sql.raw("idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' AND run_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'")),
  uniqueIndex("ai_submissions_photo_target_uq").on(t.id, t.agentId, t.entityType, t.approvedEntityId),
  index("ai_submissions_approved_entity_idx").on(t.entityType, t.approvedEntityId),
  uniqueIndex("ai_submissions_agent_key_uq").on(t.agentId, t.idempotencyKey),
  index("ai_submissions_pending_idx").on(t.status, t.createdAt),
  index("ai_submissions_agent_run_idx").on(t.agentId, t.runId, t.createdAt),
  index("ai_submissions_target_idx").on(t.entityType, t.targetId),
  check("ai_submissions_target_ck", sql.raw("(operation = 'create' AND target_id IS NULL AND expected_updated_at IS NULL AND observed_value IS NULL) OR (operation = 'alter' AND target_id IS NOT NULL AND expected_updated_at IS NOT NULL AND observed_value IS NOT NULL)")),
  check("ai_submissions_hash_ck", sql.raw("request_hash ~ '^[0-9a-f]{64}$'")),
  check("ai_submissions_payload_ck", sql.raw("jsonb_typeof(fields) = 'object' AND jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) BETWEEN 1 AND 100")),
  check("ai_submissions_review_ck", sql.raw("(status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND rejection_reason IS NULL AND approved_entity_id IS NULL) OR (status = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND rejection_reason IS NULL AND approved_entity_id IS NOT NULL) OR (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0 AND approved_entity_id IS NULL)")),
]);

/** Append-only approved source snapshots. No fetch of a supplied URL is performed. */
export const listingSources = pgTable("listing_sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => aiSubmissions.id, { onDelete: "restrict" }),
  ordinal: integer("ordinal").notNull(),
  url: text("url").notNull(),
  organization: text("organization").notNull(),
  pageTitle: text("page_title").notNull(),
  verifiedDate: text("verified_date").notNull(),
  excerpt: text("excerpt").notNull(),
  reviewedBy: text("reviewed_by").notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("listing_sources_submission_ordinal_uq").on(t.submissionId, t.ordinal),
  check("listing_sources_ordinal_ck", sql.raw("ordinal >= 0 AND ordinal < 100")),
]);

/** A source supports the exact observed field value at approval time, not every future value.
 * Historic mappings are retained even when the underlying listing is deleted. */
export const listingFieldSources = pgTable("listing_field_sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  sourceId: uuid("source_id").notNull().references(() => listingSources.id, { onDelete: "restrict" }),
  entityType: fileEntityTypeEnum("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  fieldPath: text("field_path").notNull(),
  observedValue: jsonb("observed_value").$type<Exclude<JsonValue, null>>().notNull(),
  listingVersion: timestamp("listing_version", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("listing_field_sources_source_field_uq").on(t.sourceId, t.fieldPath),
  index("listing_field_sources_target_idx").on(t.entityType, t.entityId, t.fieldPath, t.listingVersion),
  check("listing_field_sources_value_ck", sql.raw("jsonb_typeof(observed_value) <> 'null'")),
]);

export type AiSubmission = typeof aiSubmissions.$inferSelect;
