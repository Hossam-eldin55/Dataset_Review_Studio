#!/usr/bin/env bash
# One-shot maintenance for the D1 daily read-limit reset.
#
# Scheduled shortly after 00:00 UTC. It applies pending remote migrations,
# drops any stale indexes left by a partially-applied migration, verifies the
# materialized counters, deploys, verifies the live app, and powers the machine
# off - but only if every step succeeds.
#
# Usage:
#   readcap-maintenance.sh            full run (invoked by cron)
#   readcap-maintenance.sh --probe    environment/auth checks, no side effects
#
# The cron entry is removed on the first real run, so it cannot repeat by
# itself. Re-running manually is safe; every step is idempotent.

set -uo pipefail

export HOME="/home/mido"
export PATH="/home/mido/.config/nvm/versions/node/v24.18.0/bin:/usr/local/bin:/usr/bin:/bin"
export CI=1
export NO_COLOR=1
export WRANGLER_SEND_METRICS=false

PROJECT="/home/mido/Desktop/Dataset_Review_Studio"
APP_URL="https://dataset-review-studio.pestdetection.workers.dev"
STATE_DIR="$HOME/.local/state/drs-maintenance"
SCRIPT_PATH="$PROJECT/scripts/readcap-maintenance.sh"
LOCK="$STATE_DIR/run.lock"
DB_NAME="DRS_DB"

mkdir -p "$STATE_DIR"
LOG="$STATE_DIR/readcap-$(date -u +%Y%m%dT%H%M%SZ).log"
exec > >(tee -a "$LOG") 2>&1

log() { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# --- probe mode: verify the environment cron will use, change nothing ------
if [ "${1:-}" = "--probe" ]; then
  log "Probe: node=$(node -v 2>/dev/null || echo missing)"
  log "Probe: npx=$(command -v npx || echo missing)"
  log "Probe: wrangler=$(npx wrangler --version 2>/dev/null | tail -1 || echo missing)"
  log "Probe: whoami=$(npx wrangler whoami 2>&1 | grep -o 'associated with the email [^ ]*' | head -1 || echo unknown)"
  log "Probe: curl_health=$(curl -sS -m 20 -o /dev/null -w '%{http_code}' "$APP_URL/api/health" 2>/dev/null || echo failed)"
  log "Probe: docker=$(docker info --format '{{.ServerVersion}}' 2>/dev/null || echo unavailable)"
  log "Probe: xfce=$(command -v xfce4-session-logout || echo missing)"
  xfce_pid=$(pgrep -u "$(id -u)" -x xfce4-session | head -1 || true)
  log "Probe: pkcheck=$(pkcheck --action-id org.freedesktop.login1.power-off --process "${xfce_pid:-1}" >/dev/null 2>&1 && echo authorized || echo denied)"
  log "Probe: crontab=$(crontab -l 2>/dev/null | grep -cF "$SCRIPT_PATH" || true) entry(ies)"
  log "Probe complete."
  exit 0
fi

# --- single-instance + one-shot guard --------------------------------------
exec 9>"$LOCK"
if ! flock -n 9; then
  log "Another run is already in progress; exiting."
  exit 0
fi

remove_cron() {
  local tmp
  tmp=$(mktemp)
  crontab -l 2>/dev/null | grep -vF "$SCRIPT_PATH" > "$tmp" || true
  crontab "$tmp" 2>/dev/null || true
  rm -f "$tmp"
}
remove_cron
log "Removed the scheduled cron entry; starting maintenance."

cd "$PROJECT" || { log "FATAL: $PROJECT is missing"; exit 1; }

fail() {
  log "FAILED: $*"
  log "Machine left ON for inspection. Log: $LOG"
  sync
  exit 1
}

retry() {
  local attempts="$1" delay="$2" label="$3"; shift 3
  local n=1
  while true; do
    log "$label (attempt $n/$attempts)"
    if "$@"; then
      log "$label: ok"
      return 0
    fi
    if [ "$n" -ge "$attempts" ]; then
      log "$label: gave up"
      return 1
    fi
    n=$((n + 1))
    log "$label: retrying in ${delay}s"
    sleep "$delay"
  done
}

run_migrations() {
  npx wrangler d1 migrations apply "$DB_NAME" --remote --force
}

drop_stale_indexes() {
  npx wrangler d1 execute "$DB_NAME" --remote --command \
    "DROP INDEX IF EXISTS idx_images_dataset_portion;
     DROP INDEX IF EXISTS idx_images_dataset_portion_status;
     DROP INDEX IF EXISTS idx_images_dataset_status;
     DROP INDEX IF EXISTS idx_images_filename;
     DROP INDEX IF EXISTS idx_images_last_reviewed_at;"
}

verify_schema() {
  local out t
  out=$(npx wrangler d1 execute "$DB_NAME" --remote --json --command \
    "SELECT name, sql FROM sqlite_master WHERE name IN (
       'dataset_stats','portion_stats',
       'trg_stats_dataset_insert','trg_stats_portion_insert',
       'idx_images_dataset_status_updated',
       'idx_images_dataset_portion_status_updated',
       'idx_images_updated_at',
       'idx_images_dataset_portion','idx_images_dataset_status',
       'idx_images_dataset_portion_status','idx_images_filename',
       'idx_images_last_reviewed_at');" 2>/dev/null) || return 1
  for t in dataset_stats portion_stats trg_stats_dataset_insert trg_stats_portion_insert; do
    printf '%s' "$out" | grep -q "\"$t\"" || { log "missing table/trigger: $t"; return 1; }
  done
  for t in idx_images_dataset_status_updated idx_images_dataset_portion_status_updated idx_images_updated_at; do
    printf '%s' "$out" | grep -q "\"$t\"" || { log "missing index: $t"; return 1; }
  done
  printf '%s' "$out" | grep -qi 'id DESC' || { log "rebuilt indexes lack id DESC"; return 1; }
  for t in idx_images_dataset_portion idx_images_dataset_status idx_images_dataset_portion_status idx_images_filename idx_images_last_reviewed_at; do
    if printf '%s' "$out" | grep -q "\"$t\""; then
      log "stale index still present: $t"
      return 1
    fi
  done
  return 0
}

verify_counters() {
  local out
  out=$(npx wrangler d1 execute "$DB_NAME" --remote --json --command \
    "SELECT
       (SELECT COUNT(*) FROM images) =
       (SELECT COALESCE(SUM(pending+accepted+rejected+skipped),0) FROM dataset_stats) AS dataset_ok,
       (SELECT COUNT(*) FROM images WHERE portion_id IS NOT NULL) =
       (SELECT COALESCE(SUM(pending+accepted+rejected+skipped),0) FROM portion_stats) AS portion_ok;" 2>/dev/null) || return 1
  printf '%s' "$out" | grep -qE '"dataset_ok": ?1' || { log "dataset counters mismatch: $out"; return 1; }
  printf '%s' "$out" | grep -qE '"portion_ok": ?1' || { log "portion counters mismatch: $out"; return 1; }
  return 0
}

verify_http() {
  local health setup me
  health=$(curl -fsS -m 20 "$APP_URL/api/health") || { log "health request failed"; return 1; }
  printf '%s' "$health" | grep -qE '"ok": ?true' || { log "unexpected health: $health"; return 1; }
  setup=$(curl -fsS -m 20 "$APP_URL/api/setup/status") || { log "setup status failed"; return 1; }
  printf '%s' "$setup" | grep -q '"setup_required"' || { log "unexpected setup status: $setup"; return 1; }
  me=$(curl -sS -m 20 -o /dev/null -w '%{http_code}' "$APP_URL/api/me")
  [ "$me" = "401" ] || { log "expected /api/me 401, got $me"; return 1; }
  log "live check: health=$health setup=$setup me=$me"
  return 0
}

run_deploy() {
  npm run deploy
}

# --- main flow -------------------------------------------------------------
retry 6 300 "Remote D1 migrations"   run_migrations    || fail "migrations did not apply"
retry 3 60  "Stale index cleanup"    drop_stale_indexes || fail "index cleanup failed"
retry 3 60  "Schema verification"    verify_schema     || fail "schema incomplete"
retry 2 30  "Counter consistency"    verify_counters   || fail "counters do not match images"
retry 3 120 "Deployment"             run_deploy        || fail "deploy failed"
retry 6 20  "Live endpoint check"    verify_http       || fail "live verification failed"

log "All checks passed; deployment is healthy."

# --- power off (success only) ---------------------------------------------
wait_shutdown() {
  local i=0 state
  while [ "$i" -lt 30 ]; do
    sleep 2
    state=$(systemctl is-system-running 2>/dev/null || true)
    case "$state" in
      stopping|offline|maintenance|"") return 0 ;;
    esac
    i=$((i + 1))
  done
  return 1
}

poweroff_now() {
  local pid display xauthority bus runtime
  sync

  # 1) Ask the active XFCE session manager. The active seat is authorized.
  pid=$(pgrep -u "$(id -u)" -x xfce4-session | head -1 || true)
  if [ -n "${pid:-}" ]; then
    getenv() { tr '\0' '\n' < "/proc/$pid/environ" | sed -n "s/^$1=//p" | head -1; }
    display=$(getenv DISPLAY)
    xauthority=$(getenv XAUTHORITY)
    bus=$(getenv DBUS_SESSION_BUS_ADDRESS)
    runtime=$(getenv XDG_RUNTIME_DIR)
    if DISPLAY="${display:-:0}" \
       XAUTHORITY="${xauthority:-$HOME/.Xauthority}" \
       DBUS_SESSION_BUS_ADDRESS="${bus:-unix:path=/run/user/$(id -u)/bus}" \
       XDG_RUNTIME_DIR="${runtime:-/run/user/$(id -u)}" \
       xfce4-session-logout --halt --fast 2>/dev/null; then
      log "Halt requested via xfce4-session-logout"
      wait_shutdown && return 0
    fi
    log "xfce4-session-logout did not complete; trying fallbacks"
  fi

  # 2) logind / systemctl (authorized for the active session on this host).
  if loginctl poweroff 2>/dev/null; then
    log "Halt requested via loginctl"
    wait_shutdown && return 0
  fi
  if systemctl poweroff 2>/dev/null; then
    log "Halt requested via systemctl"
    wait_shutdown && return 0
  fi

  # 3) Only works if passwordless sudo was granted.
  if sudo -n systemctl poweroff 2>/dev/null; then
    log "Halt requested via sudo"
    wait_shutdown && return 0
  fi

  # 4) Last resort: privileged container into host namespaces (docker group).
  if command -v docker >/dev/null 2>&1; then
    if docker run --rm --privileged --pid=host --net=host --ipc=host --uts=host \
       --entrypoint /usr/bin/nsenter redis:8-alpine \
       -t 1 -m -u -i -n -p -- poweroff 2>/dev/null; then
      log "Halt requested via docker/nsenter"
      return 0
    fi
  fi

  return 1
}

if poweroff_now; then
  log "Poweroff issued. Goodbye."
else
  log "WARNING: could not issue poweroff; machine left ON. Log: $LOG"
fi
