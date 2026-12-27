#!/usr/bin/env bash
# One run of the whole chain: source → data contract → audit → review → proof → site.
#
#   scripts/nightly.sh synthetic    the invented fixture: no download of agency data, no key, no cost
#   scripts/nightly.sh real         the agency's public export, on this machine only
#
# Environment:
#   AGUAS_REVIEWER=claude     ask the real reviewer (needs credentials in the environment; default: stub)
#   AGUAS_CAP_USD=5           most the review may spend in this run
#   AGUAS_MONTH_CAP_USD=40    most all runs sharing the ledger may spend in a calendar month
#   AGUAS_DAY=YYYY-MM-DD      the day to close in the proof log (default: today, UTC)
#   AGUAS_NO_TSA=1            close the day without asking a timestamp authority (offline)
#   AGUAS_BOOT=1000           resamples for the audit's intervals
#   AGUAS_SKIP_SITE=1         stop before building the site
#
# Everything is written under data/, which Git ignores, and into the site's own
# ignored folders. Nothing is uploaded and nothing is published by this script.
#
# A day in the proof log is closed once. Running this twice on one day with
# different records stops at the seal step; that is the log refusing to be
# rewritten, not a fault.
set -euo pipefail

KIND="${1:-}"
case "$KIND" in
  real | synthetic) ;;
  *) echo "usage: scripts/nightly.sh synthetic|real" >&2; exit 2 ;;
esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$ROOT/data/$KIND"
DAY="${AGUAS_DAY:-$(date -u +%F)}"
REVIEWER="${AGUAS_REVIEWER:-stub}"
SYN=()
[ "$KIND" = synthetic ] && SYN=(--synthetic)
PY="${PYTHON:-python3}"

step() { printf '\n== %s\n' "$1"; }

cd "$ROOT/pipeline"
if [ "$KIND" = real ]; then
  step "fetch the public export (current year) and the rain record"
  "$PY" -m aguas fetch
  "$PY" -m aguas weather || echo "weather: not refreshed; the audit uses what is cached"
fi

step "data contract → bundle and proof records"
"$PY" -m aguas build "${SYN[@]}"

step "audit, scoreboard, findings and the day's forecasts"
"$PY" -m aguas audit "${SYN[@]}" --seal --boot "${AGUAS_BOOT:-1000}"

step "review the findings ($REVIEWER)"
cd "$ROOT/packages/oversight"
node src/cli.ts review \
  --in "$DATA/audit/findings.json" --out "$DATA/oversight" --records "$DATA/records" \
  --reviewer "$REVIEWER" --cap-usd "${AGUAS_CAP_USD:-5}" --month-cap-usd "${AGUAS_MONTH_CAP_USD:-40}" \
  --ledger "$ROOT/data/oversight-ledger.jsonl"

step "close $DAY in the proof log and check the whole log"
cd "$ROOT/packages/proof"
TSA=()
[ -n "${AGUAS_NO_TSA:-}" ] && TSA=(--no-tsa)
node src/cli.ts seal --records "$DATA/records" --log "$DATA/proof" --day "$DAY" --kind "$KIND" "${TSA[@]}"
VERIFY=()
[ -n "${AGUAS_NO_TSA:-}" ] && VERIFY=(--allow-unanchored)
node src/cli.ts verify --log "$DATA/proof" --records "$DATA/records" "${VERIFY[@]}"

if [ -n "${AGUAS_SKIP_SITE:-}" ]; then
  step "done (site not built)"
  exit 0
fi

step "site"
cd "$ROOT"
AGUAS_DATA="$KIND" pnpm --filter @aguas/observatorio data
pnpm --filter @aguas/observatorio build
step "done: apps/observatorio/out"
