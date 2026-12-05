#!/bin/bash
# Deploy the Black Belt Prep app to Cloudflare Pages project "bbprep", production branch main only.
# Preview: https://bbprep-example.pages.dev
# Do NOT attach a custom domain or change DNS from this script (go-live is a separate, approved step).
# Never deploys to staff-example, leads, or the testing projects.
# Needs wrangler 4 in $WRANGLER_DIR (default /tmp/wr4) and a wrangler OAuth login.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-YOUR_CLOUDFLARE_ACCOUNT_ID}"
WR="${WRANGLER_DIR:-/tmp/wr4}/node_modules/.bin/wrangler"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/public" "$STAGE/node_modules/.cache"; echo '{"private": true}' > "$STAGE/package.json"
cp -r "$ROOT/site/." "$STAGE/public/"
# never ship school email addresses or secrets in site files
if grep -rqE "@(your-school-domain)|service_role|SERVICE_ROLE" "$STAGE/public" --exclude-dir=vendor 2>/dev/null; then echo "Refusing to deploy: unexpected addresses or secrets in site files" >&2; exit 1; fi
cd "$STAGE"
if ! "$WR" pages project list 2>/dev/null | grep -qE "(^|[│| ])bbprep([│| ]|$)"; then
  "$WR" pages project create bbprep --production-branch main
fi
"$WR" pages deploy public --project-name bbprep --branch main --commit-dirty=true
