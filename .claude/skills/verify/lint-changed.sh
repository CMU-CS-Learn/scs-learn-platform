#!/usr/bin/env bash
# Lint only the files this branch changes: committed, staged, unstaged and new.
#
#   bash .claude/skills/verify/lint-changed.sh [base]      default base: origin/main
#
# A whole-repo `npm run lint` reports errors that were on main before your change, so it
# cannot tell you whether your change is clean. This can.
set -euo pipefail

BASE="${1:-origin/main}"
cd "$(git rev-parse --show-toplevel)"
MERGE_BASE=$(git merge-base "$BASE" HEAD)

FILES=$(
  {
    git diff --name-only --diff-filter=ACMR "$MERGE_BASE" -- '*.ts' '*.tsx' '*.mts' '*.js' '*.jsx' '*.mjs'
    git ls-files --others --exclude-standard -- '*.ts' '*.tsx' '*.mts' '*.js' '*.jsx' '*.mjs'
  } | sort -u
)

if [ -z "$FILES" ]; then
  echo "No changed TypeScript or JavaScript files against $BASE. Nothing to lint."
  exit 0
fi

echo "Linting $(echo "$FILES" | wc -l | tr -d ' ') changed file(s) against $BASE:"
echo "$FILES" | sed 's/^/  /'
echo "$FILES" | tr '\n' '\0' | xargs -0 npx eslint
echo "No lint errors in the changed files."
