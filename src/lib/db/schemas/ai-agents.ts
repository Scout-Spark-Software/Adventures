import { pgTable, text, timestamp, uuid, boolean, index, uniqueIndex, pgEnum } from "drizzle-orm/pg-core";

export const aiAgentEnvironment = pgEnum("ai_agent_environment", ["live", "test"]);

export const aiAgents = pgTable("ai_agents", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  scopes: text("scopes").array().notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
});

export const aiAgentTokens = pgTable(
  "ai_agent_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentId: uuid("agent_id").notNull().references(() => aiAgents.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    publicId: text("public_id").notNull().unique(),
    tokenHash: text("token_hash").notNull(),
    environment: aiAgentEnvironment("environment").notNull(),
    scopes: text("scopes").array().notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: text("revoked_by"),
  },
  (table) => [index("ai_agent_tokens_agent_id_idx").on(table.agentId), uniqueIndex("ai_agent_tokens_agent_token_uq").on(table.agentId, table.id)]
);

export type AiAgent = typeof aiAgents.$inferSelect;
export type AiAgentToken = typeof aiAgentTokens.$inferSelect;

