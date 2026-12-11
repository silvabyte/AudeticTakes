#!/usr/bin/env bash
# Checks that CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID can do what a
# deploy needs, and says in plain words how to fix whatever is missing.
# Alchemy's own errors at this stage hide the cause (for example "credentials
# can't access it" for an account with no workers.dev subdomain), so the
# Deploy workflow runs this first.
#
# Usage: CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... scripts/cloudflare-preflight.sh
# Exits 1 when a deploy would fail. Needs curl and jq.
set -uo pipefail

API="${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4}"
token="${CLOUDFLARE_API_TOKEN:-}"
# Pasted secrets often carry a trailing newline or spaces.
account="$(printf '%s' "${CLOUDFLARE_ACCOUNT_ID:-}" | tr -d '[:space:]')"
problems=()

say() { printf '%s\n' "$*"; }
problem() {
  problems+=("$1")
  say "  ✗ $1"
}

# GET a path; sets $status (HTTP code) and $body.
get() {
  local out
  out="$(curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $token" "$API$1" 2>&1)" || true
  status="${out##*$'\n'}"
  body="${out%$'\n'*}"
}
errors() { jq -r '[.errors[]? | "\(.code): \(.message)"] | join("; ")' <<<"$body" 2>/dev/null; }

if [ -z "$token" ]; then
  say "✗ The CLOUDFLARE_API_TOKEN secret is empty."
  exit 1
fi
if [ -z "$account" ]; then
  say "✗ The CLOUDFLARE_ACCOUNT_ID secret is empty."
  exit 1
fi
if ! [[ "$account" =~ ^[0-9a-f]{32}$ ]]; then
  say "✗ CLOUDFLARE_ACCOUNT_ID doesn't look like an account ID (32 characters, 0-9 and a-f)."
  say "  Copy it from the Cloudflare dashboard: Account home → the ⋯ menu next to your account → Copy account ID."
  exit 1
fi

say "Checking the Cloudflare token and account…"

# 1. The token itself. User tokens verify at /user, account tokens at /accounts.
get "/user/tokens/verify"
if [ "$status" != 200 ]; then
  get "/accounts/$account/tokens/verify"
fi
if [ "$status" = 200 ] && [ "$(jq -r '.result.status' <<<"$body")" = active ]; then
  say "  ✓ Token is valid and active"
else
  problem "The API token is invalid, expired or disabled ($(errors)). Create a new one and update the CLOUDFLARE_API_TOKEN secret."
  # Nothing else can be checked without a working token.
  say ""
  say "Deploy can't continue."
  exit 1
fi

# 2. The account. 403/404 here means the token wasn't given this account, or
#    the ID belongs to another account.
get "/accounts/$account/workers/scripts"
case "$status" in
  200) say "  ✓ Token can manage Workers in this account" ;;
  403 | 404)
    problem "The token can't manage Workers in account $account ($(errors)). Check that CLOUDFLARE_ACCOUNT_ID is the right account, and that the token has Account → Workers Scripts → Edit with this account selected under Account Resources."
    ;;
  *) problem "Unexpected response listing Workers (HTTP $status: $(errors))." ;;
esac

# 3. The workers.dev subdomain, where the app is served. Brand-new accounts
#    don't have one, and the dashboard no longer always asks for one, so claim
#    it here: WORKERS_SUBDOMAIN if set, else "<owner>-<repo>" from GitHub.
get "/accounts/$account/workers/subdomain"
current="$(jq -r '.result.subdomain // empty' <<<"$body" 2>/dev/null)"
if [ "$status" = 200 ] && [ -n "$current" ]; then
  say "  ✓ workers.dev subdomain: $current.workers.dev"
elif [ "$status" = 404 ] || [ "$status" = 200 ]; then
  wanted="${WORKERS_SUBDOMAIN:-${GITHUB_REPOSITORY:-}}"
  # Lowercase letters, digits and dashes, no leading/trailing dash, ≤ 63.
  wanted="$(printf '%s' "$wanted" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-' | tr -s '-' | sed 's/^-*//; s/-*$//' | cut -c1-63 | sed 's/-*$//')"
  if [ -z "$wanted" ]; then
    problem "This account has no workers.dev subdomain yet. Set the WORKERS_SUBDOMAIN repository variable to the name you want (your app will live at <name>.workers.dev), then run Deploy again."
  else
    out="$(curl -sS -w '\n%{http_code}' -X PUT -H "Authorization: Bearer $token" \
      -H 'Content-Type: application/json' --data "{\"subdomain\":\"$wanted\"}" \
      "$API/accounts/$account/workers/subdomain" 2>&1)" || true
    status="${out##*$'\n'}"
    body="${out%$'\n'*}"
    if [ "$status" = 200 ]; then
      say "  ✓ Claimed the workers.dev subdomain: $wanted.workers.dev"
    else
      problem "This account has no workers.dev subdomain, and claiming \"$wanted\" failed ($(errors)). The name may be taken: set the WORKERS_SUBDOMAIN repository variable to another name (letters, digits and dashes), then run Deploy again."
    fi
  fi
else
  problem "The token can't read the account's workers.dev subdomain ($(errors)). Give it Account → Workers Scripts → Edit."
fi

# 4. Secrets Store: Alchemy keeps its deploy state behind a secret there.
get "/accounts/$account/secrets_store/stores"
case "$status" in
  200) say "  ✓ Token can use the Secrets Store" ;;
  *) problem "The token can't use the Secrets Store ($(errors)). Edit the token and add Account → Secrets Store → Edit." ;;
esac

# 5. D1 holds the songs, takes, lyrics and fans.
get "/accounts/$account/d1/database"
case "$status" in
  200) say "  ✓ Token can use D1" ;;
  *) problem "The token can't use D1 databases ($(errors)). Edit the token and add Account → D1 → Edit." ;;
esac

# 6. R2 holds the audio. It must be turned on in the dashboard once.
get "/accounts/$account/r2/buckets"
if [ "$status" = 200 ]; then
  say "  ✓ Token can use R2"
elif grep -q '10042' <<<"$body"; then
  problem "R2 isn't turned on for this account. In the Cloudflare dashboard, open R2 Object Storage (Ctrl K finds it) and enable it (the free tier needs no charges, but Cloudflare may ask for a payment method). Then run Deploy again."
else
  problem "The token can't use R2 ($(errors)). Edit the token and add Account → Workers R2 Storage → Edit."
fi

say ""
if [ "${#problems[@]}" -eq 0 ]; then
  say "Cloudflare is ready."
  exit 0
fi

say "Fix these, then run Deploy again:"
for p in "${problems[@]}"; do say "  • $p"; done
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Cloudflare isn't ready to deploy"
    for p in "${problems[@]}"; do echo "- $p"; done
  } >>"$GITHUB_STEP_SUMMARY"
fi
exit 1
