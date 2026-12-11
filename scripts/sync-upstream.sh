#!/usr/bin/env bash
# Proposes the latest Audetic Takes release to an artist's fork.
#
# Run from a checkout of the fork with full history (the Sync upstream
# workflow does this weekly). It finds the newest upstream release tag
# (vX.Y.Z, pre-releases ignored), and if the fork's main does not contain it
# yet, merges it into the branch audetic-update/vX.Y.Z and opens or updates a
# pull request into main. The artist's own files always win the merge.
#
# When it cannot do that safely (merge conflicts outside the artist's files,
# or a workflow change it has no permission to push) it opens an issue that
# explains what to do instead, and exits 0.
#
# Environment:
#   UPSTREAM_URL        upstream repository (default: the GitHub repo)
#   BASE_BRANCH         the fork's deploy branch (default: main)
#   DRY_RUN=1           do everything locally, but skip push and gh; print instead
#   GH_TOKEN            token for gh (pull requests and issues)
#   AUDETIC_SYNC_TOKEN  optional PAT with workflows write, needed to push
#                       updates that change .github/workflows/
#   GITHUB_REPOSITORY   owner/repo, used to build the authenticated push URL
#
# The last line printed starting with "RESULT:" is one of: no-release,
# up-to-date, already-proposed, pr, conflict, needs-sync-fork.

set -euo pipefail

UPSTREAM_URL=${UPSTREAM_URL:-https://github.com/silvabyte/AudeticTakes.git}
BASE_BRANCH=${BASE_BRANCH:-main}
DRY_RUN=${DRY_RUN:-0}
AUDETIC_SYNC_TOKEN=${AUDETIC_SYNC_TOKEN:-}
UPSTREAM_REF=refs/audetic/upstream

# Commits are made by the Actions bot, without touching git config.
export GIT_AUTHOR_NAME='github-actions[bot]'
export GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME
export GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

log() { printf '%s\n' "$*" >&2; }
dry() { [[ $DRY_RUN == 1 ]]; }
result() { printf 'RESULT: %s\n' "$1"; }

# Paths the artist owns. The merge never changes them. .env.example is the
# upstream template, so it is not one of them.
is_artist_path() {
  case $1 in
    .env.example) return 1 ;;
    artist/* | .env | .env.*) return 0 ;;
    *) return 1 ;;
  esac
}

# Prints the latest stable release tag of the upstream, or nothing.
latest_release_tag() {
  git ls-remote --tags --refs "$UPSTREAM_URL" 'v*' |
    awk '{ sub("refs/tags/", "", $2); print $2 }' |
    grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' |
    sort -V |
    tail -n 1 || true
}

# Prints the version field of package.json at a commit, or 0.0.0.
version_at() {
  git show "$1:package.json" 2>/dev/null |
    sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' |
    head -n 1 | grep . || echo 0.0.0
}

# Prints the CHANGELOG.md sections (Keep a Changelog) at a commit whose
# version is greater than $2 and at most $3.
changelog_between() {
  git show "$1:CHANGELOG.md" 2>/dev/null | awk -v from="$2" -v to="$3" '
    function cmp(a, b,   x, y, i) {
      split(a, x, "."); split(b, y, ".")
      for (i = 1; i <= 3; i++) {
        if (x[i] + 0 < y[i] + 0) return -1
        if (x[i] + 0 > y[i] + 0) return 1
      }
      return 0
    }
    /^## \[/ {
      v = $0; sub(/^## \[v?/, "", v); sub(/\].*/, "", v)
      keep = (v ~ /^[0-9]+\.[0-9]+\.[0-9]+$/ && cmp(v, from) > 0 && cmp(v, to) <= 0)
    }
    /^\[[^]]+\]: / { next }
    keep { print }
  ' || true
}

# Opens an issue, or updates the open one with the same title.
open_issue() {
  local title=$1 body=$2 existing
  if dry; then
    log "DRY RUN: would open or update issue: $title"
    printf '%s\n' "$body" >&2
    return
  fi
  existing=$(gh issue list --state open --search "in:title \"$title\"" \
    --json number,title --jq ".[] | select(.title == \"$title\") | .number" | head -n 1)
  if [[ -n $existing ]]; then
    gh issue edit "$existing" --body "$body" >/dev/null
    log "Updated issue #$existing: $title"
  else
    gh issue create --title "$title" --body "$body"
  fi
}

push_branch() {
  local branch=$1 token=$2 remote=origin
  if dry; then
    log "DRY RUN: would push $branch"
    return
  fi
  if [[ -n $token && -n ${GITHUB_REPOSITORY:-} ]]; then
    remote="https://x-access-token:${token}@github.com/${GITHUB_REPOSITORY}.git"
  fi
  git push --force "$remote" "refs/heads/$branch:refs/heads/$branch"
}

TAG=$(latest_release_tag)
if [[ -z $TAG ]]; then
  log "No release tags found at $UPSTREAM_URL."
  result no-release
  exit 0
fi
VERSION=${TAG#v}

git fetch --quiet --no-tags --force "$UPSTREAM_URL" "+refs/tags/$TAG:$UPSTREAM_REF"
UPSTREAM=$(git rev-parse "$UPSTREAM_REF^{commit}")

if git rev-parse --verify --quiet "refs/remotes/origin/$BASE_BRANCH" >/dev/null; then
  MAIN=$(git rev-parse "refs/remotes/origin/$BASE_BRANCH")
else
  MAIN=$(git rev-parse "refs/heads/$BASE_BRANCH")
fi

if git merge-base --is-ancestor "$UPSTREAM" "$MAIN"; then
  log "$BASE_BRANCH already includes Audetic Takes $TAG."
  result up-to-date
  exit 0
fi

BRANCH="audetic-update/$TAG"
TITLE="Update Audetic Takes to $TAG"
ISSUE_TITLE="Audetic Takes $TAG needs a manual update"
CURRENT=$(version_at "$MAIN")
log "Updating from $CURRENT to $VERSION on $BRANCH."

SYNC_HELP="**To apply it:** open your repository on GitHub, click **Sync fork**, then **Update branch**. The Deploy workflow ships the update once it lands on \`$BASE_BRANCH\`. If GitHub reports conflicts, or you are unsure, ask for help in the Audetic Takes repository: https://github.com/silvabyte/AudeticTakes/issues"

# Merge in a throwaway worktree so the current checkout is never disturbed.
WORKTREE=$(mktemp -d)
cleanup() { git worktree remove --force "$WORKTREE" >/dev/null 2>&1 || true; rm -rf "$WORKTREE"; }
trap cleanup EXIT
git worktree add --quiet --force -B "$BRANCH" "$WORKTREE" "$MAIN"

merge_ok=0
git -C "$WORKTREE" merge --quiet --no-ff --no-commit "$UPSTREAM" >/dev/null 2>&1 || merge_ok=$?

# Conflicts in the artist's own files resolve to the artist's version.
conflicts=()
while IFS= read -r path; do
  [[ -z $path ]] && continue
  if is_artist_path "$path"; then
    if git cat-file -e "$MAIN:$path" 2>/dev/null; then
      git -C "$WORKTREE" checkout "$MAIN" -- "$path"
    else
      git -C "$WORKTREE" rm --quiet --force -- "$path"
    fi
  else
    conflicts+=("$path")
  fi
done < <(git -C "$WORKTREE" diff --name-only --diff-filter=U)

if ((${#conflicts[@]} > 0)); then
  git -C "$WORKTREE" merge --abort
  # shellcheck disable=SC2016 # literal Markdown backticks
  list=$(printf -- '- `%s`\n' "${conflicts[@]}")
  log "Merge conflicts outside artist files:"
  log "$list"
  open_issue "$ISSUE_TITLE" "Audetic Takes $TAG is out, but it could not be merged automatically because these files were changed both here and upstream:

$list

$SYNC_HELP"
  result conflict
  exit 0
fi
if ! git -C "$WORKTREE" rev-parse --quiet --verify MERGE_HEAD >/dev/null; then
  log "Merging $TAG failed for an unexpected reason (merge exit status $merge_ok)."
  exit 1
fi

# Artist files win even where the merge was clean.
if [[ -n $(git ls-tree -r --name-only "$MAIN" -- artist) ]]; then
  git -C "$WORKTREE" checkout "$MAIN" -- artist/
fi
while IFS= read -r path; do
  if [[ $path == .env* ]] && is_artist_path "$path"; then
    git -C "$WORKTREE" checkout "$MAIN" -- "$path"
  fi
done < <(git ls-tree --name-only "$MAIN")

git -C "$WORKTREE" commit --quiet --no-verify -m "$TITLE"

NOTES=$(changelog_between "$UPSTREAM" "$CURRENT" "$VERSION")
[[ -n $NOTES ]] || NOTES="_No changelog entries found between $CURRENT and $VERSION._"
BODY="This updates your Audetic Takes from **$CURRENT** to **$VERSION**.

Your own files under \`artist/\` are kept exactly as they are on \`$BASE_BRANCH\`.

**Review and merge; the Deploy workflow ships it.**

## What's new

$NOTES"

# GITHUB_TOKEN may not push commits that change .github/workflows/ (that
# needs the workflows permission, which Actions never grants it), so such an
# update needs AUDETIC_SYNC_TOKEN, or the Sync fork button.
PUSH_TOKEN=${GH_TOKEN:-}
if [[ -n $(git log --format= --name-only "$MAIN..$BRANCH" -- .github/workflows) ]]; then
  if [[ -z $AUDETIC_SYNC_TOKEN ]]; then
    log "This update changes .github/workflows/ and AUDETIC_SYNC_TOKEN is not set."
    open_issue "$ISSUE_TITLE" "Audetic Takes $TAG is out. It changes the GitHub workflows in \`.github/workflows/\`, which the automatic updater is not allowed to push with the default token.

$SYNC_HELP

To let future updates like this arrive as pull requests, add a repository secret named \`AUDETIC_SYNC_TOKEN\`: a fine-grained personal access token for this repository with **Contents**, **Pull requests** and **Workflows** set to read and write.

## What's new

$NOTES"
    result needs-sync-fork
    exit 0
  fi
  PUSH_TOKEN=$AUDETIC_SYNC_TOKEN
fi

# Skip the push when an earlier run already proposed exactly this update.
if git rev-parse --verify --quiet "refs/remotes/origin/$BRANCH" >/dev/null &&
  git merge-base --is-ancestor "$UPSTREAM" "refs/remotes/origin/$BRANCH" &&
  git merge-base --is-ancestor "$MAIN" "refs/remotes/origin/$BRANCH"; then
  log "origin/$BRANCH already proposes $TAG on top of $BASE_BRANCH."
  pushed=already
else
  push_branch "$BRANCH" "$PUSH_TOKEN"
  pushed=yes
fi

if dry; then
  log "DRY RUN: would open or update pull request '$TITLE' ($BRANCH -> $BASE_BRANCH) with body:"
  printf '%s\n' "$BODY"
else
  # A token with more rights than GITHUB_TOKEN also makes CI run on the PR.
  if [[ -n $AUDETIC_SYNC_TOKEN ]]; then export GH_TOKEN=$AUDETIC_SYNC_TOKEN; fi
  number=$(gh pr list --head "$BRANCH" --base "$BASE_BRANCH" --state open --json number --jq '.[0].number // empty')
  if [[ -n $number ]]; then
    gh pr edit "$number" --title "$TITLE" --body "$BODY" >/dev/null
    log "Updated pull request #$number."
  elif ! gh pr create --head "$BRANCH" --base "$BASE_BRANCH" --title "$TITLE" --body "$BODY"; then
    # Repositories must allow Actions to create pull requests (Settings >
    # Actions > General). Fall back to an issue that links the branch.
    open_issue "$ISSUE_TITLE" "Audetic Takes $TAG is ready on the branch \`$BRANCH\`, but a pull request could not be opened automatically.

Open one from that branch into \`$BASE_BRANCH\`, or allow it next time under **Settings > Actions > General > Allow GitHub Actions to create and approve pull requests**.

**Review and merge; the Deploy workflow ships it.**

## What's new

$NOTES"
  fi

  # Close proposals for older releases that this one supersedes.
  gh pr list --state open --base "$BASE_BRANCH" --json number,headRefName \
    --jq ".[] | select(.headRefName | startswith(\"audetic-update/\")) | select(.headRefName != \"$BRANCH\") | .number" |
    while IFS= read -r old; do
      gh pr close "$old" --delete-branch --comment "Superseded by $TAG."
    done
fi

if [[ $pushed == already ]]; then result already-proposed; else result pr; fi
