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

# A pre-filled account API token with exactly the permissions a deploy needs
# (permission group IDs: Workers Scripts, Workers R2 Storage, D1 and Secrets
# Store edit; Account Settings and Workers Tail read). Keep in step with README.
TOKEN_URL="https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22e086da7e2179491d91ee5f35b3ca210a%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22bf7481a1826f439697cb59a20b22293e%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%2209b2857d1c31407795e75e3fed8617a1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22adc8fa2bc6124928a8b3314dc63a1235%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22c1fde68c7bcc44588cbb6ddbc16d6480%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%2205880cd1bdc24d8bae0be2136972816b%22%2C%22type%22%3A%22edit%22%7D%5D&name=Audetic%20Takes%20deploy"
R2_URL="https://dash.cloudflare.com/?to=/:account/r2/overview"
ACCOUNT_ID_HINT="In the Cloudflare dashboard, press Ctrl K (⌘ K on a Mac), type \"copy account id\" and press Enter, then paste it into the CLOUDFLARE_ACCOUNT_ID secret."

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
  say "  $ACCOUNT_ID_HINT"
  exit 1
fi
if ! [[ "$account" =~ ^[0-9a-f]{32}$ ]]; then
  say "✗ CLOUDFLARE_ACCOUNT_ID doesn't look like an account ID (32 characters, 0-9 and a-f)."
  say "  $ACCOUNT_ID_HINT"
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
  problem "The API token is invalid, expired or disabled ($(errors)). Create a new one with this link, which fills in every permission: $TOKEN_URL — then paste it into the CLOUDFLARE_API_TOKEN secret."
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
    problem "The token can't manage Workers in account $account ($(errors)). Either CLOUDFLARE_ACCOUNT_ID is another account ($ACCOUNT_ID_HINT) or the token is missing permissions: create a new one with this link, which fills them all in: $TOKEN_URL"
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
  problem "The token can't read the account's workers.dev subdomain ($(errors)). Create a new token with this link, which fills in every permission: $TOKEN_URL"
fi

# 4. Secrets Store: Alchemy keeps its deploy state behind a secret there.
get "/accounts/$account/secrets_store/stores"
case "$status" in
  200) say "  ✓ Token can use the Secrets Store" ;;
  *) problem "The token can't use the Secrets Store ($(errors)). Create a new token with this link, which fills in every permission: $TOKEN_URL (or edit your token and add Account → Secrets Store → Edit)." ;;
esac

# 5. D1 holds the songs, takes, lyrics and fans.
get "/accounts/$account/d1/database"
case "$status" in
  200) say "  ✓ Token can use D1" ;;
  *) problem "The token can't use D1 databases ($(errors)). Create a new token with this link, which fills in every permission: $TOKEN_URL (or edit your token and add Account → D1 → Edit)." ;;
esac

# 6. R2 holds the audio. It must be turned on in the dashboard once.
get "/accounts/$account/r2/buckets"
if [ "$status" = 200 ]; then
  say "  ✓ Token can use R2"
elif grep -q '10042' <<<"$body"; then
  problem "R2 (where your audio is stored) isn't turned on for this account. Open $R2_URL and enable it. The free tier is enough, though Cloudflare may ask for a payment method."
else
  problem "The token can't use R2 ($(errors)). Create a new token with this link, which fills in every permission: $TOKEN_URL (or edit your token and add Account → Workers R2 Storage → Edit)."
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
