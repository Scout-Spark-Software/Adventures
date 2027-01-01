#!/usr/bin/env bash
# Passes only when releasing commit $HEAD_SHA into $BASE_REF gives exactly the tree that
# commit has, and the preview deploy for it succeeded. Needs the full git history.
set -euo pipefail

: "${REPO:?}" "${HEAD_SHA:?}" "${BASE_REF:?}"
attempts=${GATE_ATTEMPTS:-80}

# The merge result is what goes live. If the base has a change that preview lacks (a hotfix,
# say), that result was never deployed or tested. Merge commits alone change nothing.
merged=$(git merge-tree --write-tree "origin/$BASE_REF" "$HEAD_SHA") || merged=""
if [ "${merged%%$'\n'*}" != "$(git rev-parse "$HEAD_SHA^{tree}")" ]; then
  echo "$BASE_REF has changes that this preview commit lacks. Merge $BASE_REF into preview and let it deploy." >&2
  exit 1
fi

for ((i = 1; i <= attempts; i++)); do
  run=$(gh api "repos/$REPO/actions/workflows/deploy-preview.yml/runs?head_sha=$HEAD_SHA&per_page=1" \
    --jq '.workflow_runs[0] // empty | "\(.status) \(.conclusion) \(.html_url)"')
  read -r status conclusion url <<<"$run" || true
  if [ "${status:-}" = "completed" ]; then
    echo "Preview deploy $conclusion: $url"
    [ "$conclusion" = "success" ] && exit 0
    exit 1
  fi
  echo "Waiting for the preview deploy of $HEAD_SHA (${status:-not started})"
  sleep 30
done

echo "No finished preview deploy for $HEAD_SHA. Re-run this check once it finishes." >&2
exit 1
