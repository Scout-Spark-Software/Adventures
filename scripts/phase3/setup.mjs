import {pg} from "./db.ts";
import fs from "node:fs";
import {getTableColumns,getTableName} from "drizzle-orm";
import * as schema from "./schemas.ts";
import * as enums from "./src/lib/db/schemas/enums.ts";
for(const e of Object.values(enums)) if(typeof e==="function"&&e.enumName)
 await pg.exec("CREATE TYPE "+e.enumName+" AS ENUM ("+e.enumValues.map(x=>"'"+x+"'").join(",")+")");
for(const t of [schema.files,schema.addresses,schema.hikes,schema.campingSites,schema.backpacking]){
 const cols=Object.values(getTableColumns(t)).filter(c=>!c.name.startsWith("photo_")).map(c=>c.name+" "+c.getSQLType()+(c.name==="id"?" PRIMARY KEY DEFAULT gen_random_uuid()":c.getSQLType()==="timestamp"?" DEFAULT now()":"")+(c.notNull?" NOT NULL":"")+(c.name==="featured"?" DEFAULT false":""));
 await pg.exec("CREATE TABLE "+getTableName(t)+" ("+cols.join(",")+")");
}
await pg.exec(fs.readFileSync("migration.sql","utf8"));
console.log("migration passed");
await pg.exec("CREATE TABLE feature_types(name text, active boolean); CREATE TABLE amenity_types(key text, active boolean); CREATE TABLE facility_types(key text, active boolean); INSERT INTO amenity_types VALUES ('water',true),('toilets',true)");
