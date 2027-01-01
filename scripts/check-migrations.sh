#!/usr/bin/env bash
# Fails when the Drizzle schema has changes that no committed migration covers.
set -euo pipefail

count() { find migrations -name '*.sql' | wc -l; }

before=$(count)
npx drizzle-kit generate
if [ "$(count)" != "$before" ]; then
  echo "The schema changed without a migration. Run 'npm run db:generate', review the SQL and commit it." >&2
  exit 1
fi
