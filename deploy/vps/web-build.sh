#!/bin/sh
# The student web (Expo static export). Runs inside the `web-build` service (workspace target of Dockerfile.admin);
# /out is $WEB_ROOT on the host (default /srv/sites/www/$SITE-app), which the main Caddy serves from its
# /srv/www/<same name>/current. The URLs come from docker-compose.yml. One site (spec §7.1, §7.7): the export is built
# with the /app base path (apps/mobile/app.json experiments.baseUrl), so it is served at /app/ on the dashboard's host
# and every URL it writes (pages, /app/_expo/static, /app/sw.js) carries the prefix; the files inside the export do not.
# Atomic: the export is copied to /out/releases/<id>, then the relative symlink /out/current is swapped in one
# rename (mv -T); only the new release and the one live before it are kept. Prints counts only.
set -eu
: "${EXPO_PUBLIC_SUPABASE_URL:?web-build: EXPO_PUBLIC_SUPABASE_URL غائب — يضبطه docker-compose.yml من API_HOST}"
: "${EXPO_PUBLIC_SUPABASE_ANON_KEY:?web-build: EXPO_PUBLIC_SUPABASE_ANON_KEY غائب — يضبطه docker-compose.yml من ANON_KEY}"
: "${EXPO_PUBLIC_ADMIN_URL:?web-build: EXPO_PUBLIC_ADMIN_URL غائب — يضبطه docker-compose.yml من ADMIN_HOST}"
unset EXPO_PUBLIC_PREVIEW
# A writable HOME and TMPDIR of our own (Expo keeps state in ~/.expo and caches under TMPDIR), no telemetry, CI mode.
# corepack prepared pnpm as root at image build time; keep finding that cache after HOME moves.
export COREPACK_HOME="${COREPACK_HOME:-$HOME/.cache/node/corepack}"
export HOME=/tmp/home TMPDIR=/tmp/expo-tmp EXPO_NO_TELEMETRY=1 CI=1
mkdir -p "$HOME" "$TMPDIR"
diag() {
  w=no; [ -w "$HOME" ] && w=yes
  echo "web-build: uid $(id -u) · HOME $HOME writable $w · node $(node -p process.versions.node) · pnpm $(pnpm --version) · NODE_OPTIONS ${NODE_OPTIONS:-—} · cpus $(nproc)"
  # cgroup v2: was anything in this container killed for memory, and how high did it go?
  if [ -r /sys/fs/cgroup/memory.events ]; then
    echo "web-build: cgroup oom_kill $(awk '/^oom_kill /{print $2}' /sys/fs/cgroup/memory.events) · peak $(( $(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0) / 1048576 )) MiB · max $(cat /sys/fs/cgroup/memory.max 2>/dev/null)"
  fi
  return 0
}
diag
cd /app
rm -rf apps/mobile/dist
# As CI's production export (no --clear); two Metro workers keep the forks inside the container's memory cap.
if ! pnpm --filter mobile exec expo export -p web --max-workers 2 >/tmp/export.log 2>&1; then
  n=$(wc -l </tmp/export.log)
  echo "web-build: expo export failed — log of $n lines; first 40 (the error names its module here):"
  head -40 /tmp/export.log
  if [ "$n" -gt 40 ]; then echo "web-build: … last 60:"; tail -60 /tmp/export.log; fi
  diag
  exit 1
fi
tail -3 /tmp/export.log
test -f apps/mobile/dist/index.html || { echo "web-build: dist/index.html missing"; exit 1; }
# Built for /app, as CI checks it (ci.yml, mobile-web), before anything is copied or swapped: its pages load the build
# from /app/_expo/static, and no page or bundle names a root /_expo path (that would be the dashboard's).
grep -q 'src="/app/_expo/static/js/web/entry-' apps/mobile/dist/index.html \
  || { echo "web-build: dist/index.html does not load /app/_expo/static (base path missing from app.json?)"; exit 1; }
if grep -rlE '"/_expo/static/' apps/mobile/dist/ >/dev/null; then echo "web-build: the export names a root /_expo path"; exit 1; fi
# The installable web app (PWA brief 2026-11-30): Expo copies apps/mobile/public/ to the export root — the worker, the
# offline page and its icon (precached). The manifest is the site's one, at the root, served by the dashboard. A past
# day or week is one exported page with placeholder params (QA-15), which Caddy serves for /app/log/<period>/<date>.
for f in sw.js offline.html icons/icon-192.png 'log/[period]/[date].html'; do
  test -f "apps/mobile/dist/$f" || { echo "web-build: dist/$f missing"; exit 1; }
done
# The service worker carries the build's version (a hash of everything it caches): a new one for every deploy that
# changes any of it, so phones drop the old caches. Prints the version and a count.
node apps/mobile/scripts/stamp-sw.mjs apps/mobile/dist || { echo "web-build: the service worker could not be stamped"; exit 1; }
if grep -q "^var VERSION = 'unstamped';" apps/mobile/dist/sw.js; then echo "web-build: dist/sw.js is unstamped"; exit 1; fi
# -w: whole words, as in CI — expo-router's own `__internal__previewId` does not count.
if grep -rlw "fakeSupabase\|__preview" apps/mobile/dist/ >/dev/null; then echo "web-build: preview code in the export"; exit 1; fi

id=$(date -u +%Y%m%d%H%M%S)
OUT=/out
# @release begin — the copy, the swap and the pruning; check-env.sh runs this block on a scratch $OUT.
# The release live before this build (releases/<id> as written below; empty on the first build). It is kept, not
# «the two newest by name»: after a round that rolled current back (README «الموقع الواحد» step 7, web_back), the
# newest but one is the release that round abandoned, and the one current points to would go.
prev=$(readlink "$OUT/current" 2>/dev/null || true)
prev=${prev##*/}
mkdir -p "$OUT/releases"
# Leftovers of an interrupted copy are never live: remove them.
find "$OUT/releases" -mindepth 1 -maxdepth 1 -type d -name '*.tmp' -exec rm -rf {} +
rm -rf "$OUT/releases/$id.tmp"
cp -a apps/mobile/dist "$OUT/releases/$id.tmp"
chmod -R a+rX "$OUT/releases/$id.tmp"
mv "$OUT/releases/$id.tmp" "$OUT/releases/$id"
ln -sfn "releases/$id" "$OUT/.current.new"
mv -T "$OUT/.current.new" "$OUT/current"
# Keep the live release and the one live before it; never either of them. A deploy round may also remove releases
# newer than current before building (README step 7) — it never touches current either, so the two agree.
find "$OUT/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.tmp' -printf '%f\n' \
  | while read -r old; do [ "$old" = "$id" ] || [ "$old" = "$prev" ] || rm -rf "$OUT/releases/$old"; done
# @release end
echo "web-build: release $id · files $(find "$OUT/current/" -type f | wc -l) · html $(find "$OUT/current/" -name '*.html' | wc -l) · lang=ar $(grep -c 'lang="ar"' "$OUT/current/index.html")"
