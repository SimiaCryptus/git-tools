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

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}")"

DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-recurse|--keep-logs|--fail-fast|--continue-on-error) shift ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --log-dir|--tail-lines)
      [[ $# -ge 2 ]] || { echo "ERROR: $1 requires a value" >&2; exit 2; }
      shift 2 ;;
    --log-dir=*|--tail-lines=*) shift ;;
    -h|--help)
      echo "Usage: ./$SCRIPT_NAME [--no-recurse] [--dry-run]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

# Submodules (git-untangle, gitscope, pgit, git-fs-watcher) do not deploy
# independently; this parent script builds and deploys the unified site.
run_self() {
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
    return 1
  fi

  if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
    echo "Building unified site (gateway + docs + demos + GitScope PWA at /scope/)..."
    node "${ROOT_DIR}/site/build.mjs"
  fi

  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] Would sync ${OUT_DIR}/ to s3://${BUCKET}/ and invalidate CloudFront distribution ${DIST_ID}"
    return 0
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
}

run_self
