// Run from the repository root with Node 24. This test never uses DATABASE_URL,
// Neon, WorkOS or R2. Only temporary copies have their SvelteKit aliases rewritten.
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "adventures-phase3-"));
const write = (name, content) => {
  const path = join(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
try {
  write("package.json", JSON.stringify({ private: true, type: "module" }));
  execFileSync("npm", ["install", "--ignore-scripts", "--no-fund", "--no-audit",
    "@electric-sql/pglite@0.6.4", "drizzle-orm@0.45.1"], { cwd: dir, stdio: "inherit" });
  const aliases = {
    "$lib/db/schemas": "schemas", "$lib/db": "db", "$lib/server/slug": "slug", "@sveltejs/kit": "kit",
  };
  const schemas = ["ai-agents", "ai-submissions", "addresses", "hikes", "camping-sites", "backpacking",
    "alterations", "photo-submissions", "files", "enums"];
  const paths = ["src/lib/allowed-fields.ts", "src/lib/server/alteration-values.ts",
    "src/lib/server/location-alteration.ts", "src/lib/server/review-moderation.ts",
    ...schemas.map(name => "src/lib/db/schemas/" + name + ".ts"),
    ...readdirSync("src/lib/server/agents").filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map(name => "src/lib/server/agents/" + name)];
  for (const path of paths) {
    let code = readFileSync(path, "utf8");
    for (const [alias, target] of Object.entries(aliases))
      code = code.replaceAll('"' + alias + '"', JSON.stringify(pathToFileURL(join(dir, target + ".ts")).href));
    write(path, code.replace(/from "(\.{1,2}\/[^"]+)(?<!\.ts)"/g, 'from "$1.ts"'));
  }
  write("kit.ts", "export function error(status, message) {throw Object.assign(new Error(message), {status})}");
  write("src/lib/db/schemas/councils.ts", 'export const councils = { id: "unused" };');
  const slug = 'export const generateUniqueSlug = async name => name.toLowerCase().replaceAll(" ", "-");';
  write("slug.ts", slug);
  write("src/lib/server/slug.ts", slug);
  write("schemas.ts", schemas.map(name => 'export * from "./src/lib/db/schemas/' + name + '.ts";').join("\n"));
  write("db.ts", [
    'import {PGlite} from "@electric-sql/pglite";',
    'import {drizzle} from "drizzle-orm/pglite";',
    'import * as schema from "./schemas.ts";',
    'export const pg = new PGlite();',
    'export const db = drizzle(pg, {schema});',
  ].join("\n"));
  copyFileSync("docs/migrations/2026-12-21-ai-agents-additive-candidate.sql", join(dir, "migration.sql"));
  for (const name of ["setup", "cases"]) copyFileSync("scripts/phase3/" + name + ".mjs", join(dir, name + ".mjs"));
  execFileSync(process.execPath, ["cases.mjs"], { cwd: dir, stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
