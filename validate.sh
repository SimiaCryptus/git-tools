#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}")"
SCRIPT_BASE="${SCRIPT_NAME%.sh}"

RECURSE=1
KEEP_LOGS=0
FAIL_FAST=0
LOG_DIR=""
TAIL_LINES=30
PASS_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-recurse) RECURSE=0; shift ;;
    --keep-logs) KEEP_LOGS=1; shift ;;
    --fail-fast) FAIL_FAST=1; shift ;;
    --continue-on-error) FAIL_FAST=0; shift ;;
    --log-dir)
      [[ $# -ge 2 ]] || { echo "ERROR: --log-dir requires a path" >&2; exit 2; }
      LOG_DIR="$2"; shift 2 ;;
    --log-dir=*) LOG_DIR="${1#*=}"; shift ;;
    --tail-lines)
      [[ $# -ge 2 ]] || { echo "ERROR: --tail-lines requires a number" >&2; exit 2; }
      TAIL_LINES="$2"; shift 2 ;;
    --tail-lines=*) TAIL_LINES="${1#*=}"; shift ;;
    -h|--help)
      echo "Usage: ./$SCRIPT_NAME [--no-recurse] [--keep-logs] [--log-dir <dir>] [--tail-lines <n>] [--fail-fast]"
      exit 0
      ;;
    *) PASS_ARGS+=("$1"); shift ;;
  esac
done

run_self() {
  echo "Validating git-tools unified site build (child repos run unit test coverage)..."
  node "${ROOT_DIR}/site/build.mjs"
}

if [[ "$RECURSE" -eq 0 || ! -f ".gitmodules" ]]; then
  run_self
  exit 0
fi

RUN_TS="$(date +%Y%m%d-%H%M%S)"
if [[ -z "$LOG_DIR" ]]; then
  LOG_DIR="${ROOT_DIR}/logs/${SCRIPT_BASE}-${RUN_TS}-$$"
fi
mkdir -p "$LOG_DIR"
FAILED_LOG="${LOG_DIR}/failed.log"

JOB_NAMES=()
JOB_STATUSES=()
JOB_CODES=()
JOB_ELAPSED=()
JOB_LOGS=()
FAILED_INDICES=()
FAILURES=0

record_job() {
  local label="$1" rc="$2" elapsed="$3" job_log="$4"
  local idx="${#JOB_NAMES[@]}"
  JOB_NAMES+=("$label")
  JOB_CODES+=("$rc")
  JOB_ELAPSED+=("${elapsed}s")

  if [[ "$rc" -eq 0 ]]; then
    JOB_STATUSES+=("OK")
    if [[ "$KEEP_LOGS" -eq 0 ]]; then
      rm -f "$job_log"
      JOB_LOGS+=("")
    else
      JOB_LOGS+=("$job_log")
    fi
  else
    JOB_STATUSES+=("FAILED")
    JOB_LOGS+=("$job_log")
    FAILED_INDICES+=("$idx")
    FAILURES=$((FAILURES + 1))
    {
      printf '========================================================================\n'
      printf 'FAILED: %s (exit %d, %ss)\n' "$label" "$rc" "$elapsed"
      printf 'Logfile: %s\n' "$job_log"
      printf '========================================================================\n'
      cat "$job_log"
      printf '\n'
    } >> "$FAILED_LOG"
  fi
}

run_job() {
  local label="$1" workdir="$2"
  shift 2
  local safe_name
  safe_name="$(printf '%s' "$label" | sed 's|[^A-Za-z0-9._-]|__|g')"
  local job_log="${LOG_DIR}/${safe_name}.log"
  local start end rc

  echo "==> [$label] $*"
  start="$(date +%s)"
  set +e
  (cd "$workdir" && "$@") 2>&1 | tee "$job_log"
  rc="${PIPESTATUS[0]}"
  set -e
  end="$(date +%s)"

  record_job "$label" "$rc" "$((end - start))" "$job_log"
  return "$rc"
}

ABORTED=0
while IFS= read -r child; do
  [[ -n "$child" && -d "$child" ]] || continue
  if [[ -x "$child/$SCRIPT_NAME" ]]; then
    if ! run_job "$child" "$ROOT_DIR/$child" "./$SCRIPT_NAME" ${PASS_ARGS[@]+"${PASS_ARGS[@]}"}; then
      if [[ "$FAIL_FAST" -eq 1 ]]; then
        ABORTED=1
        break
      fi
    fi
  else
    safe_name="$(printf '%s' "$child" | sed 's|[^A-Za-z0-9._-]|__|g')"
    missing_log="${LOG_DIR}/${safe_name}.log"
    printf 'ERROR: Missing executable %s/%s\n' "$child" "$SCRIPT_NAME" | tee "$missing_log" >&2
    record_job "$child" 127 0 "$missing_log"
    if [[ "$FAIL_FAST" -eq 1 ]]; then
      ABORTED=1
      break
    fi
  fi
done < <(git config -f .gitmodules --get-regexp '^submodule\..*\.path$' | awk '{print $2}')

if [[ "$ABORTED" -eq 0 ]]; then
  run_job "(self)" "$ROOT_DIR" run_self || true
fi

PASSED=$(( ${#JOB_NAMES[@]} - FAILURES ))
printf '\n==> Job Status Summary (%s): total=%d passed=%d failed=%d\n' \
  "$SCRIPT_NAME" "${#JOB_NAMES[@]}" "$PASSED" "$FAILURES"
for i in "${!JOB_NAMES[@]}"; do
  if [[ "${JOB_STATUSES[$i]}" == "FAILED" ]]; then
    printf '  %-44s FAILED (exit %s) (%s) %s\n' \
      "${JOB_NAMES[$i]}" "${JOB_CODES[$i]}" "${JOB_ELAPSED[$i]}" "${JOB_LOGS[$i]}"
  else
    printf '  %-44s %-16s (%s)%s\n' \
      "${JOB_NAMES[$i]}" "${JOB_STATUSES[$i]}" "${JOB_ELAPSED[$i]}" "${JOB_LOGS[$i]:+ ${JOB_LOGS[$i]}}"
  fi
done

if [[ "$FAILURES" -gt 0 ]]; then
  printf '\n==> Failed Job Log Tails (last %d lines each)\n' "$TAIL_LINES"
  for i in "${FAILED_INDICES[@]}"; do
    printf '\n--- FAILED: %s (exit %s) ---\n' "${JOB_NAMES[$i]}" "${JOB_CODES[$i]}"
    printf 'Full log: %s\n' "${JOB_LOGS[$i]}"
    if [[ "$TAIL_LINES" -gt 0 && -f "${JOB_LOGS[$i]}" ]]; then
      tail -n "$TAIL_LINES" "${JOB_LOGS[$i]}" | sed 's/^/  | /'
    fi
  done
  printf '\nCombined failed logs saved to: %s\n' "$FAILED_LOG"
  exit 1
fi

if [[ "$KEEP_LOGS" -eq 0 ]]; then
  rmdir "$LOG_DIR" 2>/dev/null || true
else
  printf '\nLogs retained in: %s\n' "$LOG_DIR"
fi
