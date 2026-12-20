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
      echo "Usage: ./fixup.sh [--no-recurse]"
      exit 0
      ;;
    *) PASS_ARGS+=("$arg") ;;
  esac
done

if [[ "$RECURSE" -eq 1 && -f ".gitmodules" ]]; then
  while IFS= read -r child; do
    [[ -n "$child" && -d "$child" ]] || continue
    if [[ -x "$child/fixup.sh" ]]; then
      echo "==> [$child] ./fixup.sh"
      (cd "$child" && ./fixup.sh "${PASS_ARGS[@]}")
    else
      echo "ERROR: Missing executable $child/fixup.sh" >&2
      exit 1
    fi
  done < <(git config -f .gitmodules --get-regexp '^submodule\..*\.path$' | awk '{print $2}')
fi

echo "No formatters configured for git-tools parent; skipping (no-op)."
