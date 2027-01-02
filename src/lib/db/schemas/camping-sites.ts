import {
  pgTable,
  text,
  timestamp,
  boolean,
  jsonb,
  uuid,
  numeric,
  customType,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});
import { statusEnum, petPolicyEnum, firePolicyEnum, siteTypeEnum } from "./enums";
import { addresses } from "./addresses";
import { councils } from "./councils";

export const campingSites = pgTable("camping_sites", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  addressId: uuid("address_id").references(() => addresses.id),
  councilId: uuid("council_id").references(() => councils.id),
  capacity: text("capacity"),
  amenities: jsonb("amenities"),
  facilities: jsonb("facilities"),
  reservationInfo: text("reservation_info"),
  costPerNight: numeric("cost_per_night", { precision: 10, scale: 2 }),
  baseFee: numeric("base_fee", { precision: 10, scale: 2 }),
  operatingSeasonStart: text("operating_season_start"),
  operatingSeasonEnd: text("operating_season_end"),
  petPolicy: petPolicyEnum("pet_policy").notNull(),
  reservationRequired: boolean("reservation_required").default(false),
  siteType: siteTypeEnum("site_type").notNull(),
  // Set by an admin only: a council has approved this location for Cub Scout camping.
  cubCampingApproved: boolean("cub_camping_approved").default(false).notNull(),
  firePolicy: firePolicyEnum("fire_policy").notNull(),
  slug: text("slug").unique().notNull(),
  searchVector: tsvector("search_vector"),
  status: statusEnum("status").default("pending").notNull(),
  featured: boolean("featured").default(false).notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type CampingSite = typeof campingSites.$inferSelect;
export type NewCampingSite = typeof campingSites.$inferInsert;
