#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
engine=${CONTAINER_ENGINE:-docker}
tmp=$(mktemp -d)
cleanup() {
    if [[ -n ${cid:-} ]]; then "$engine" rm -f "$cid" >/dev/null; fi
    rm -rf "$tmp"
}
trap cleanup EXIT

cid=$("$engine" run -d --add-host backend:127.0.0.1 -p 127.0.0.1::80 \
    -v "$PWD/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$PWD/dist:/usr/share/nginx/html:ro" docker.io/nginx:alpine)
"$engine" exec "$cid" nginx -t
address=$("$engine" port "$cid" 80/tcp)

# nginx -t validates syntax before the container necessarily accepts HTTP.
# Docker can reset a connection while the published port is coming up.
for attempt in {1..5}; do
    if curl -fsS --max-time 2 -o /dev/null "http://$address/"; then
        break
    else
        status=$?
    fi
    if (( attempt == 5 || (status != 7 && status != 56) )); then
        exit "$status"
    fi
    sleep 1
done

check_response() {
    local path=$1 expected_file=$2 expected_cache=$3
    curl -fsS --retry 4 --retry-connrefused "http://$address/$path" \
        -D "$tmp/headers" -o "$tmp/body"
    cmp "$expected_file" "$tmp/body"
    local cache
    cache=$(awk 'tolower($1)=="cache-control:" {sub(/^[^:]+: /,""); sub(/\r$/,""); print}' "$tmp/headers")
    if [[ "$cache" != "$expected_cache" ]]; then
        echo "Unexpected Cache-Control on /$path: $cache" >&2
        exit 1
    fi
    echo "Checked /$path"
}

for path in sw.js 'sw.js?v=2'; do
    check_response "$path" dist/sw.js 'no-store, no-cache, must-revalidate'
done
check_response '' dist/index.html ''
check_response explorer dist/index.html ''
check_response manifest.webmanifest dist/manifest.webmanifest ''
for asset in dist/assets/index-*.js; do
    check_response "${asset#dist/}" "$asset" ''
done
