#!/usr/bin/env bash
# Cuts a release locally: bumps package.json, commits and tags. It does not
# push; pushing the tag runs the Release workflow, which publishes the GitHub
# Release that artists' forks pick up.
#
# Usage: bun run release 0.2.0

set -euo pipefail

VERSION=${1:-}
VERSION=${VERSION#v}
if [[ ! $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: bun run release X.Y.Z" >&2
  exit 1
fi
TAG="v$VERSION"

cd "$(git rev-parse --show-toplevel)"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "The working tree is not clean. Commit or stash your changes first." >&2
  exit 1
fi
if git rev-parse --verify --quiet "refs/tags/$TAG" >/dev/null; then
  echo "Tag $TAG already exists." >&2
  exit 1
fi
if ! grep -qE "^## \[${VERSION//./\\.}\]" CHANGELOG.md 2>/dev/null; then
  echo "CHANGELOG.md has no '## [$VERSION]' section. Add one first." >&2
  exit 1
fi

# Replace only the top-level "version" field, keeping the file's formatting.
# shellcheck disable=SC2016 # JavaScript, not shell
VERSION=$VERSION bun -e '
  const fs = require("node:fs")
  const text = fs.readFileSync("package.json", "utf8")
  fs.writeFileSync("package.json", text.replace(/"version":\s*"[^"]*"/, `"version": "${process.env.VERSION}"`))
'
if ! grep -q "^  \"version\": \"$VERSION\"" package.json; then
  echo "Could not set the version in package.json." >&2
  git checkout -- package.json
  exit 1
fi

git add package.json
git commit --quiet -m "Release $TAG"
git tag -a "$TAG" -m "Release $TAG"

echo "Tagged $TAG. To publish it, run:"
echo "  git push origin $(git branch --show-current) $TAG"
