#!/bin/sh
# The student web (Expo static export). Runs inside the `web-build` service (workspace target of Dockerfile.admin);
# /out is $WEB_ROOT on the host (default /srv/sites/www/$SITE-app), which the main Caddy serves from its
# /srv/www/<same name>/current. The URLs come from docker-compose.yml. One site (spec §7.1, §7.7): the export is built
# with the /app base path (apps/mobile/app.json experiments.baseUrl), so it is served at /app/ on the dashboard's host
# and every URL it writes (pages, /app/_expo/static, /app/sw.js) carries the prefix; the files inside the export do not.
# Atomic: the export is copied to /out/releases/<id>, then the relative symlink /out/current is swapped in one
# rename (mv -T); only the two newest releases are kept. Prints counts only.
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
# Built for /app: its pages load the build from /app/_expo/static (a root path would be the dashboard's).
grep -q 'src="/app/_expo/static/js/web/entry-' apps/mobile/dist/index.html \
  || { echo "web-build: dist/index.html does not load /app/_expo/static (base path missing from app.json?)"; exit 1; }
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
mkdir -p /out/releases
# Leftovers of an interrupted copy are never live: remove them.
find /out/releases -mindepth 1 -maxdepth 1 -type d -name '*.tmp' -exec rm -rf {} +
rm -rf "/out/releases/$id.tmp"
cp -a apps/mobile/dist "/out/releases/$id.tmp"
chmod -R a+rX "/out/releases/$id.tmp"
mv "/out/releases/$id.tmp" "/out/releases/$id"
ln -sfn "releases/$id" /out/.current.new
mv -T /out/.current.new /out/current
# Keep the live release and the one before it.
find /out/releases -mindepth 1 -maxdepth 1 -type d ! -name '*.tmp' -printf '%f\n' | sort -r | tail -n +3 \
  | while read -r old; do rm -rf "/out/releases/$old"; done
echo "web-build: release $id · files $(find /out/current/ -type f | wc -l) · html $(find /out/current/ -name '*.html' | wc -l) · lang=ar $(grep -c 'lang="ar"' /out/current/index.html)"
