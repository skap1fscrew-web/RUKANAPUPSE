#!/usr/bin/env bash
set -euo pipefail
exec 9>/run/lock/allplugs-publish.lock
flock -n 9 || exit 0
repo=https://github.com/skap1fscrew-web/RUKANAPUPSE.git
branch=codex/timeweb-migration
root=/opt/allplugs
state=/var/lib/allplugs-publish
defer_during_stock_close() {
 local utc_clock
 utc_clock=$(date -u +%H%M)
 # 23:55—00:04 МСК. Даём сбору в 23:59 завершиться без перезапуска.
 if (( 10#$utc_clock >= 2055 && 10#$utc_clock < 2105 )); then
  logger -t allplugs-publish 'Deferred for the inventory close'
  exit 0
 fi
}
defer_during_stock_close
mkdir -p "$state"
sha=$(git ls-remote "$repo" "refs/heads/$branch" | cut -f1)
[[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 1
[[ ! -f "$state/current" || $(cat "$state/current") != "$sha" ]] || exit 0
release="$state/$sha"
mkdir -p "$release"
curl --fail --location --retry 3 "https://codeload.github.com/skap1fscrew-web/RUKANAPUPSE/tar.gz/$sha" | tar xz --strip-components=1 -C "$release"
docker build --build-arg NODE_OPTIONS=--max-old-space-size=768 -f "$release/server/Dockerfile" -t "allplugs-release:$sha" "$release"
# Сначала полностью готовим файлы. index.html меняется последним.
container=$(docker create "allplugs-release:$sha")
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker cp "$container:/app/dist" "$release/dist"
defer_during_stock_close
rm -rf "$state/previous-dist"
cp -a "$root/server/dist" "$state/previous-dist"
defer_during_stock_close
docker tag server-app allplugs-previous
cp -a "$release/dist/assets/." "$root/server/dist/assets/"
cp "$release/dist/index.html" "$root/server/dist/index.html"
docker tag "allplugs-release:$sha" server-app
cd "$root/server"
docker compose -f compose.yaml -f compose.proxy.yaml -f compose.timeweb.yaml up -d --no-build --force-recreate app
for attempt in {1..30}; do
 if curl -fsS http://127.0.0.1:3000/healthz >/dev/null; then
  printf '%s\n' "$sha" > "$state/current"
  logger -t allplugs-publish "Published $sha"
  exit 0
 fi
 sleep 2
done
cp -a "$state/previous-dist/." "$root/server/dist/"
docker tag allplugs-previous server-app
docker compose -f compose.yaml -f compose.proxy.yaml -f compose.timeweb.yaml up -d --no-build --force-recreate app
exit 1
