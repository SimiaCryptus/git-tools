#!/usr/bin/env bash
# Unified deployment entrypoint for https://git.cognotik.com
# Builds the gateway overview, rendered docs, all submodule demo series,
# and the GitScope PWA (/scope/), then syncs to S3 and invalidates CloudFront.
#
# Usage:
#   ./deploy.sh [--no-recurse] [--dry-run] [-h|--help]
set -euo pipefail

export AWS_PAGER=""
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

RECURSE=1
DRY_RUN=0
PASS_ARGS=()

for arg in "$@"; do
  case "$arg" in
    --no-recurse) RECURSE=0 ;;
    --dry-run) DRY_RUN=1; PASS_ARGS+=("$arg") ;;
    -h|--help)
      echo "Usage: ./deploy.sh [--no-recurse] [--dry-run]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ "$RECURSE" -eq 1 && -f ".gitmodules" ]]; then
  while IFS= read -r child; do
    [[ -n "$child" && -d "$child" ]] || continue
    if [[ -x "$child/deploy.sh" ]]; then
      echo "==> [$child] ./deploy.sh"
      (cd "$child" && ./deploy.sh "${PASS_ARGS[@]}")
    else
      echo "ERROR: Missing executable $child/deploy.sh" >&2
      exit 1
    fi
  done < <(git config -f .gitmodules --get-regexp '^submodule\..*\.path$' | awk '{print $2}')
fi

./fixup.sh --no-recurse

TF_DIR="${ROOT_DIR}/terraform"
OUT_DIR="${ROOT_DIR}/dist-site"

BUCKET="${S3_BUCKET:-}"
DIST_ID="${CLOUDFRONT_DISTRIBUTION_ID:-}"

if [[ -z "${BUCKET}" || -z "${DIST_ID}" ]] && command -v terraform >/dev/null 2>&1 && [[ -d "${TF_DIR}" ]]; then
  if [[ ! -d "${TF_DIR}/.terraform" ]]; then
    echo "Initializing Terraform remote S3 backend in ${TF_DIR}..."
    terraform -chdir="${TF_DIR}" init -input=false >/dev/null 2>&1 || true
  fi
  BUCKET="${BUCKET:-$(terraform -chdir="${TF_DIR}" output -raw s3_bucket_name 2>/dev/null || true)}"
  DIST_ID="${DIST_ID:-$(terraform -chdir="${TF_DIR}" output -raw cloudfront_distribution_id 2>/dev/null || true)}"
fi

BUCKET="${BUCKET:-git.cognotik.com}"

if [[ -z "${DIST_ID}" ]]; then
  CF_ID="$(aws cloudfront list-distributions \
    --query "DistributionList.Items[?Aliases.Items && contains(Aliases.Items, '${BUCKET}')].Id | [0]" \
    --output text 2>/dev/null || true)"
  if [[ -n "${CF_ID}" && "${CF_ID}" != "None" && "${CF_ID}" != "null" ]]; then
    DIST_ID="${CF_ID}"
  fi
fi

if [[ -z "${DIST_ID}" ]]; then
  echo "ERROR: Could not determine CloudFront distribution ID for ${BUCKET}. Set CLOUDFRONT_DISTRIBUTION_ID or run terraform apply in ${TF_DIR}." >&2
  exit 1
fi

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  echo "Building unified site (gateway + docs + demos + GitScope PWA at /scope/)..."
  node "${ROOT_DIR}/site/build.mjs"
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] Would sync ${OUT_DIR}/ to s3://${BUCKET}/ and invalidate CloudFront distribution ${DIST_ID}"
  exit 0
fi

echo "Syncing static assets and videos to s3://${BUCKET}/..."
aws s3 sync "${OUT_DIR}/" "s3://${BUCKET}/" \
  --delete \
  --exclude "*.html" \
  --exclude "scope/sw.js" \
  --exclude "scope/workbox-*.js" \
  --exclude "scope/registerSW.js" \
  --exclude "scope/manifest.webmanifest" \
  --cache-control "public, max-age=31536000, immutable"

echo "Uploading HTML and PWA entrypoints with no-cache headers..."
aws s3 sync "${OUT_DIR}/" "s3://${BUCKET}/" \
  --exclude "*" \
  --include "*.html" \
  --include "scope/sw.js" \
  --include "scope/workbox-*.js" \
  --include "scope/registerSW.js" \
  --include "scope/manifest.webmanifest" \
  --cache-control "no-cache, no-store, must-revalidate"

echo "Invalidating CloudFront cache on distribution ${DIST_ID}..."
aws cloudfront create-invalidation \
  --no-cli-pager \
  --distribution-id "${DIST_ID}" \
  --paths "/*"

echo "Deployment complete: https://${BUCKET}"
