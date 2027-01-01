#!/usr/bin/env bash
# Read-only checks against a deployed site: bash scripts/smoke-test.sh https://example.org
set -euo pipefail

base=${1:?usage: smoke-test.sh <base-url>}
attempts=${SMOKE_ATTEMPTS:-6}

# expect <path> <status-regex>; retries while a fresh deploy propagates.
expect() {
  local path=$1 want=$2 got=""
  for ((i = 1; i <= attempts; i++)); do
    got=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 "$base$path") || got="no response"
    if [[ $got =~ ^($want)$ ]]; then
      echo "ok   $got $path"
      return 0
    fi
    [ "$i" -lt "$attempts" ] && sleep 10
  done
  echo "FAIL $got (wanted $want) $path" >&2
  return 1
}

expect / 200
expect /hikes 200
expect /camping 200
expect /backpacking 200
expect /sitemap.xml 200
expect /api/stats 200
# The query string keeps these from being answered by a cache, so they reach the database.
# That matters for the slug too: a cached list could name a hike that is gone, and fail the release.
list="/api/hikes?limit=1&smoke=$(date +%s)"
expect "$list" 200
slug=$(curl -sS --max-time 20 "$base$list" | jq -r '(.data? // .)[0].slug // empty')
if [ -n "$slug" ]; then expect "/hikes/$slug" 200; fi
# Signed-out visitors must not get the admin pages.
expect /admin '302|303|307|401|403'
