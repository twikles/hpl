#!/usr/bin/env bash
# Notes de version montrées par HPL (« Ce qui change ») : les sujets des commits
# feat/fix/perf depuis la Release précédente, sans leur préfixe.
# Usage : release-notes.sh vX.Y.Z
set -euo pipefail
tag="$1"
previous=$(git tag --list 'v[0-9]*' --sort=-v:refname | grep -vx "$tag" | head -n 1 || true)
range=${previous:+$previous..}HEAD
notes=$(git log --no-merges --format=%s "$range" |
  sed -nE 's/^(feat|fix|perf)(\([^)]*\))?!?: *(.+)$/- \3/p' | sed -n '1,12p')
if [ -n "$notes" ]; then printf '%s\n' "$notes"; else printf -- '- HPL %s\n' "$tag"; fi
