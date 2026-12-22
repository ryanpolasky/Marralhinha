#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="https://marralhinha.app"
AUTO=0
PLAYERS=4
DURATION=12
BATCH=15
STAGES="25 50 100 150 200 300 400 500"
ROOMS=""
STRESS_KEY="${STRESS_TEST_KEY:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --auto) AUTO=1; shift ;;
    --url) URL="$2"; shift 2 ;;
    --rooms) ROOMS="$2"; shift 2 ;;
    --players) PLAYERS="$2"; shift 2 ;;
    --duration) DURATION="$2"; shift 2 ;;
    --batch) BATCH="$2"; shift 2 ;;
    --stages) STAGES="$2"; shift 2 ;;
    --stress-key) STRESS_KEY="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: ./stress.sh [--auto] [--url https://marralhinha.app] [--stress-key KEY] [--rooms N] [--players 4] [--duration 12] [--stages \"25 50 100 200\"]"
      exit 0
      ;;
    *) echo "Unknown arg: $1"; exit 1 ;;
  esac
done

LOG_DIR="$ROOT_DIR/stress-logs"
mkdir -p "$LOG_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG_FILE="$LOG_DIR/stress-$STAMP.log"

ARGS=(--url "$URL" --players "$PLAYERS" --duration "$DURATION" --batch "$BATCH")
if [[ -n "$STRESS_KEY" ]]; then
  ARGS+=(--stress-key "$STRESS_KEY")
fi
if [[ "$AUTO" -eq 0 && -n "$ROOMS" ]]; then
  ARGS+=(--rooms "$ROOMS")
else
  ARGS+=(--stages "$STAGES")
fi

{
  echo "============================================================"
  echo "Marralhinha Stress Test ($STAMP)"
  echo "Log file: $LOG_FILE"
  echo "============================================================"
  node "$ROOT_DIR/scripts/stress-rooms.js" "${ARGS[@]}"
  echo "Saved log: $LOG_FILE"
} 2>&1 | tee "$LOG_FILE"
