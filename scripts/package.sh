#!/usr/bin/env bash
# Build the Chrome Web Store upload: dist/flock-rebuild-<version>.zip
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
version="$(python3 -c "import json;print(json.load(open('$root/manifest.json'))['version'])")"
out="$root/dist/flock-rebuild-$version.zip"

mkdir -p "$root/dist"
rm -f "$out"
(cd "$root" && zip -r -X -q "$out" manifest.json background.js options.html options.js src icons -x '*.DS_Store' '*/.*')
echo "Built $out"
unzip -l "$out" | tail -3
