#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

RECURSE=1
PASS_ARGS=()

for arg in "$@"; do
  case "$arg" in
    --no-recurse) RECURSE=0 ;;
    -h|--help)
      echo "Usage: ./validate.sh [--no-recurse]"
      exit 0
      ;;
    *) PASS_ARGS+=("$arg") ;;
  esac
done

if [[ "$RECURSE" -eq 1 && -f ".gitmodules" ]]; then
  while IFS= read -r child; do
    [[ -n "$child" && -d "$child" ]] || continue
    if [[ -x "$child/validate.sh" ]]; then
      echo "==> [$child] ./validate.sh"
      (cd "$child" && ./validate.sh "${PASS_ARGS[@]}")
    else
      echo "ERROR: Missing executable $child/validate.sh" >&2
      exit 1
    fi
  done < <(git config -f .gitmodules --get-regexp '^submodule\..*\.path$' | awk '{print $2}')
fi

echo "Validating git-tools unified site build (child repos run unit test coverage)..."
node "${ROOT_DIR}/site/build.mjs"
