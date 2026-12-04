#!/bin/sh
# Commit and push the contents of a standalone vault on its currently checked-out branch.
set -eu
cd "${1:?provide the vault path}"
test "$(git rev-parse --show-toplevel)" = "$(pwd -P)"
git add -A
if ! git diff --cached --quiet; then
    git commit -m "Wiki $(date '+%Y-%m-%d %H:%M %z')"
fi
export GIT_TERMINAL_PROMPT=0
git push origin HEAD
