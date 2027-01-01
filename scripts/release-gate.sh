#!/usr/bin/env bash
# Passes only when the preview deploy for commit $HEAD_SHA succeeded.
set -euo pipefail

: "${REPO:?}" "${HEAD_SHA:?}"
attempts=${GATE_ATTEMPTS:-80}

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
