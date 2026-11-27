#!/bin/sh
set -eu

cd "$(git rev-parse --show-toplevel)"

if [ -f package-lock.json ] && [ ! -d node_modules ] && command -v npm >/dev/null 2>&1; then
  npm ci --prefer-offline || true
fi

# Share downloads, generated tiles, and secrets with the main worktree (docs/walk-route/pipeline-spec.md §9).
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
if [ -n "$main" ] && [ "$main" != "$(pwd -P)" ]; then
  for p in pipeline/raw public/data/tiles .env; do
    if [ -L "$p" ]; then
      continue
    fi
    if [ -d "$p" ]; then
      rm -f "$p/.gitkeep"
      rmdir "$p" 2>/dev/null || { echo "on_create: $p is not empty, not linking" >&2; continue; }
    elif [ -e "$p" ]; then
      echo "on_create: $p exists, not linking" >&2
      continue
    fi
    [ "$p" = .env ] || mkdir -p "$main/$p"
    mkdir -p "$(dirname "$p")"
    ln -s "$main/$p" "$p"
  done
fi
