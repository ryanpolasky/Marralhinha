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

while [[ $# -gt 0 ]]; do
  case "$1" in
    --auto) AUTO=1; shift ;;
    --url) URL="$2"; shift 2 ;;
    --rooms) ROOMS="$2"; shift 2 ;;
    --players) PLAYERS="$2"; shift 2 ;;
    --duration) DURATION="$2"; shift 2 ;;
    --batch) BATCH="$2"; shift 2 ;;
    --stages) STAGES="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: ./stress.sh [--auto] [--url https://marralhinha.app] [--rooms N] [--players 4] [--duration 12] [--stages \"25 50 100 200\"]"
      exit 0
      ;;
    *) echo "Unknown arg: $1"; exit 1 ;;
  esac
done

LOG_DIR="$ROOT_DIR/stress-logs"
mkdir -p "$LOG_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG_FILE="$LOG_DIR/stress-$STAMP.log"

log() {
  echo "$@" | tee -a "$LOG_FILE"
}

log "============================================================"
log "Marralhinha Stress Test ($STAMP)"
log "Target:   $URL"
log "Players:  $PLAYERS per room | Hold: ${DURATION}s | Batch: $BATCH"
log "Log file: $LOG_FILE"
log "============================================================"

if [[ "$AUTO" -eq 0 && -n "$ROOMS" ]]; then
  node "$ROOT_DIR/scripts/stress-rooms.js" \
    --url "$URL" --rooms "$ROOMS" --players "$PLAYERS" --duration "$DURATION" --batch "$BATCH" \
    2>&1 | tee -a "$LOG_FILE"
  exit 0
fi

LAST_CLEAN_ROOMS=0
TIPPING_REASON=""

for STAGE in $STAGES; do
  log ""
  log "--- Stage: $STAGE rooms ($((STAGE * PLAYERS)) sockets) ---"
  STAGE_OUT="$(node "$ROOT_DIR/scripts/stress-rooms.js" \
    --url "$URL" --rooms "$STAGE" --players "$PLAYERS" --duration "$DURATION" --batch "$BATCH" 2>&1)"
  echo "$STAGE_OUT" | tee -a "$LOG_FILE"

  STARTED="$(echo "$STAGE_OUT" | awk '/Rooms started:/ {print $3}')"
  P95_CREATE="$(echo "$STAGE_OUT" | awk '/Create p50\/p95:/ {print $6}')"
  P95_START="$(echo "$STAGE_OUT" | awk '/Start  p50\/p95:/ {print $6}')"
  BUSY="$(echo "$STAGE_OUT" | awk '/Busy rejections:/ {print $3}')"
  ERRORS="$(echo "$STAGE_OUT" | awk '/Other errors:/ {print $3}')"

  STARTED="${STARTED:-0}"
  P95_CREATE="${P95_CREATE:-0}"
  P95_START="${P95_START:-0}"
  BUSY="${BUSY:-0}"
  ERRORS="${ERRORS:-0}"

  if [[ "$BUSY" -gt 0 ]]; then
    TIPPING_REASON="Hit graceful MAX_ROOMS cap at $STAGE rooms ($BUSY busy rejections, $STARTED started)."
    break
  fi

  MAX_ERR=$(( STAGE / 20 ))
  if [[ "$MAX_ERR" -lt 1 ]]; then MAX_ERR=1; fi
  if [[ "$ERRORS" -gt "$MAX_ERR" || "$STARTED" -lt $(( STAGE - MAX_ERR )) ]]; then
    TIPPING_REASON="Error/connection ceiling reached at $STAGE rooms ($ERRORS errors, $STARTED/$STAGE started)."
    break
  fi

  if [[ "$P95_CREATE" -gt 1000 || "$P95_START" -gt 1000 ]]; then
    TIPPING_REASON="Latency ceiling reached at $STAGE rooms (create p95=${P95_CREATE}ms, start p95=${P95_START}ms)."
    break
  fi

  LAST_CLEAN_ROOMS="$STAGE"
  sleep 3
done

log ""
log "============================================================"
log "Summary:"
log "  Last clean stage: $LAST_CLEAN_ROOMS rooms ($((LAST_CLEAN_ROOMS * PLAYERS)) concurrent sockets)"
if [[ -n "$TIPPING_REASON" ]]; then
  log "  Tipping point:    $TIPPING_REASON"
else
  log "  Tipping point:    Not reached (passed all stages up to max)."
fi
log "  Saved log:        $LOG_FILE"
log "============================================================"
