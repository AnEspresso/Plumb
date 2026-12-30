#!/usr/bin/env bash
# Build the public website into _site/ from an allowlist.
# Only what is listed here is served at siteplumb.com. Repo notes (*.md),
# scripts, tests, rules files and old builds stay private by never being copied.
# Add a new public page or asset here, or it will 404 on the live site.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-_site}"
# Source maps for the stripped app code and styles are kept BESIDE the site, never in it (the Pages artifact is only $OUT).
MAPS="${OUT%/}.maps"
rm -rf "$OUT" "$MAPS"; mkdir -p "$OUT/app"

# Marketing site (root). sw.js here only retires the old root service worker.
ROOT_FILES=(index.html homeowners.html switch.html pitch-a.html 404.html
  site.css phone.css tokens.css dates.js sw.js CNAME .nojekyll
  apple-touch-icon.png icon-192.png icon-512.png icon-maskable-512.png)
ROOT_DIRS=(img)

# App files a phone needs. app/index.html is not in the repo: app/plumb.html is the only source and the
# served /app/index.html is built from it below.
APP_FILES=(plumb.html plumb.css plumb.js p.html p.css p-es.js h.html privacy.html terms.html manifest.json sw.js p-sw.js)
APP_DIRS=(tour-audio)

for f in "${ROOT_FILES[@]}"; do cp "$f" "$OUT/"; done
for d in "${ROOT_DIRS[@]}"; do cp -R "$d" "$OUT/"; done
for f in "${APP_FILES[@]}"; do cp "app/$f" "$OUT/app/"; done
for d in "${APP_DIRS[@]}"; do cp -R "app/$d" "$OUT/app/"; done
cp app/plumb.html "$OUT/app/index.html"

# Ship the app code and styles without comments and spacing (audit F10, about 150 KB less on a first open and on every release).
# Only the built copy changes: app/plumb.js and app/plumb.css stay as written, so the sim and the tests read the commented source.
# Names are kept. scripts/stripApp.js checks its own output and fails the build if it does not read back as the source.
# The line maps go to $MAPS, not into the site, so a line number in an error report can be traced to the source.
node scripts/stripApp.js js app/plumb.js "$OUT/app/plumb.js" "$MAPS/app/plumb.js.map"
node scripts/stripApp.js css app/plumb.css "$OUT/app/plumb.css" "$MAPS/app/plumb.css.map"

# Guards: parity must hold, and nothing private may slip in.
cmp "$OUT/app/index.html" "$OUT/app/plumb.html"
bad=$(cd "$OUT" && find . -type f \( -name '*.md' -o -name '*.mjs' -o -name '*.py' -o -name '*.rules' \
  -o -name '*.map' -o -name 'sim.js' -o -name 'qa*.js' -o -name 'package*.json' -o -name '*.zip' -o -name '*.bin' \) | sort)
if [ -n "$bad" ]; then echo "Private files in the site build:"; echo "$bad"; exit 1; fi
echo "Site built in $OUT: $(find "$OUT" -type f | wc -l) files, $(du -sh "$OUT" | cut -f1)"
