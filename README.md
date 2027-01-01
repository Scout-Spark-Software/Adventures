# Scouts Adventures Platform

A SvelteKit application for scouts to discover, submit, and manage hiking trails and camping sites.

## Setup

1. Install dependencies:

```bash
npm install
```

2. Set up environment variables:

```bash
cp .env.example .env
# Edit .env with your credentials
```

3. Create the tables in an empty database (or point `DATABASE_URL` at a copy of an existing one and skip this):

```bash
npm run db:push
```

4. Start development server:

```bash
npm run dev
```

## Deployment

Changes move from a pull request to preview to production, and each step has to pass before the next.

1. **Pull request into `preview`.** Checks run: unit tests, type check, ESLint, migrations match the schema, build.
2. **Merge into `preview`.** Checks run again, then database migrations, the deploy to `https://preview.adventurespark.org`, a smoke test and the browser tests.
3. **Pull request from `preview` into `main`.** The release gate passes only if that commit's preview deploy succeeded and `main` has no changes that `preview` lacks (after a hotfix, merge `main` into `preview`). Add the `hotfix` label to skip it in an emergency.
4. **Merge into `main`.** Checks run, then one release job: build, migrations, deploy, smoke test, and the scheduler Worker. If the smoke test fails, the previous Worker version is restored.

Run the checks locally with `npm run verify`.

### Database changes

Edit the schema in `src/lib/db/schemas/`, run `npm run db:generate`, review the SQL in `migrations/` and commit it. Deploys apply committed migrations only.

A rollback restores the code, not the database, so a migration must keep the previous version working: add first, and drop or rename in a later release.

`migrations/0000_baseline.sql` deliberately does nothing: it stands for the schema that already existed. To create a new database, copy an existing one (a Neon branch). `drizzle/` is the older, hand-written history.

### Manual deploy (fallback)

Only needed if CI is unavailable — requires `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` set locally and `npm run db:migrate` run against the target database first. This skips every gate above:

```bash
npm run deploy:preview      # npm run build && wrangler deploy --env preview
npm run deploy:prod         # npm run build && wrangler deploy
```

### Secrets

App secrets (WorkOS, R2, `CRON_SECRET`, etc.) are uploaded to the Worker separately from `.env`:

```bash
npm run secrets:upload:preview   # reads .env
npm run secrets:upload:prod      # reads .env.prod
```

The `adventures-scheduler` Worker (`workers/scheduler/`) has its own secrets (`APP_URL`, `CRON_SECRET`) set once per environment via `wrangler secret put` — see `CLAUDE.md` for the exact commands.
