#!/usr/bin/env bash
# Fails when the Drizzle schema has changes that no committed migration covers.
set -euo pipefail

# drizzle-kit can exit 0 without writing anything, for instance when it stops at the prompt
# asking whether a column was renamed. Only its "nothing to migrate" message counts as a pass.
output=$(npx drizzle-kit generate </dev/null 2>&1) || true
printf '%s\n' "$output"

if ! grep -q "No schema changes, nothing to migrate" <<<"$output"; then
  echo "The schema changed without a migration, or drizzle-kit could not tell. Run 'npm run db:generate', answer any prompts, review the SQL and commit it." >&2
  exit 1
fi
