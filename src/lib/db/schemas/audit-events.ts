import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const auditActorKind = pgEnum("audit_actor_kind", ["human", "agent", "system"]);
export const auditOutcome = pgEnum("audit_outcome", ["succeeded", "denied", "failed"]);

/** Security history deliberately has no cascading foreign keys or public read surface. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorKind: auditActorKind("actor_kind").notNull(),
    actorId: text("actor_id").notNull(),
    credentialId: uuid("credential_id"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    outcome: auditOutcome("outcome").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_events_actor_idx").on(table.actorKind, table.actorId, table.createdAt),
    index("audit_events_target_idx").on(table.targetType, table.targetId, table.createdAt),
  ]
);
