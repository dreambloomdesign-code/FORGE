#!/usr/bin/env bash
set -euo pipefail

CODEX_HOME_DIR="${CODEX_HOME:-$HOME/.codex}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_SRC="$ROOT/cowart-plugin"
SKILL_SRC="$ROOT/skills/cowart-fast-annotated-imagegen"
PLUGIN_DST="$CODEX_HOME_DIR/plugins/cache/personal/cowart/0.1.2"
SKILL_DST="$CODEX_HOME_DIR/skills/cowart-fast-annotated-imagegen"
STAMP="$(date +%Y%m%d-%H%M%S)"
SKIP_NPM="${SKIP_NPM:-0}"
DRY_RUN="${DRY_RUN:-0}"

copy_tree() {
  local from="$1"
  local to="$2"
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] copy $from -> $to"
    return
  fi
  mkdir -p "$(dirname "$to")"
  if [[ -e "$to" ]]; then
    mv "$to" "$to.backup-$STAMP"
    echo "Backed up existing path to $to.backup-$STAMP"
  fi
  cp -R "$from" "$to"
}

[[ -d "$PLUGIN_SRC" ]] || { echo "Missing cowart-plugin folder: $PLUGIN_SRC" >&2; exit 1; }
[[ -d "$SKILL_SRC" ]] || { echo "Missing skill folder: $SKILL_SRC" >&2; exit 1; }

copy_tree "$PLUGIN_SRC" "$PLUGIN_DST"
copy_tree "$SKILL_SRC" "$SKILL_DST"

if [[ "$SKIP_NPM" != "1" ]]; then
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[dry-run] npm install in $PLUGIN_DST"
  else
    (cd "$PLUGIN_DST" && npm install)
  fi
fi

echo "FORGE installed."
echo "Cowart plugin: $PLUGIN_DST"
echo "Codex skill: $SKILL_DST"
echo "Open a Codex project and ask: Open the Cowart canvas for this project."

