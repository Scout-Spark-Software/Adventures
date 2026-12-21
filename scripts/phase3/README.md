# Phase 3 database regression checks

Run `node scripts/phase3/run.mjs` from the checkout root using Node 24 and npm.
The runner installs pinned PGlite and Drizzle packages into a temporary directory,
copies the server modules with local import paths, runs the suite and removes
the directory. It does not read a connection string or access live storage.

The fixture creates the relevant base tables from Drizzle columns, supplies
minimal reference tables, and applies the candidate SQL to an in-memory database.
The tests exercise the actual proposal, moderation, duplication and public source
queries. Authentication inputs, slug generation, thumbnail storage and SvelteKit
errors are simulated. Tests cover all three entity types, checks for lost updates
(including address edits without a listing timestamp change), duplicate detection,
credential revocation, key conflicts, pending photo linkage and audit rollback.

PGlite runs in one process. Independently verify competing transactions on an
isolated Neon branch, production schema differences, real storage, browser forms,
Cloudflare runtime behavior and migration tooling before rollout.
