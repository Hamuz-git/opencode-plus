#!/usr/bin/env bash
# Install the plugin into the official OpenCode config directory. No build or fork needed.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
config="${OPENCODE_CONFIG_DIR:-$HOME/.config/opencode}"
target="$config/plugins/opencode-projects-memory"

mkdir -p "$target"
find "$root" -maxdepth 1 -type f \
  \( -name '*.js' -o -name '*.ts' -o -name 'package.json' -o -name 'README.md' \) \
  -exec cp -f {} "$target/" \;
mkdir -p "$target/gui/locales"
cp -f "$root/gui/"*.js "$root/gui/plugin.toml" "$target/gui/"
cp -f "$root/gui/locales/"*.json "$target/gui/locales/"

# Desktop: load the Psychoscript GUI plugin directly from the user plugin folder, so it does not
# depend on the server's plugin listing (which does not expose local plugins to every client).
desktop="${XDG_DATA_HOME:-$HOME/.local/share}/opencode/plugins/projects"
mkdir -p "$desktop/locales"
cp -f "$root/gui/"*.js "$root/gui/plugin.toml" "$desktop/"
cp -f "$root/gui/locales/"*.json "$desktop/locales/"

echo "Installed to: $target"
echo "Desktop plugin: $desktop"
echo "Restart OpenCode, then try /memory, /docs, /projects and /shared."
