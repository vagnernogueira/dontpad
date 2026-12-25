#!/usr/bin/env bash
# Only the randomly allocated volume belongs to this test.
set -euo pipefail
engine=${CONTAINER_ENGINE:-podman}
image=${1:?expected IMAGE}
version=${2:-$(cat versions/dontpad.txt)}
volume=$("$engine" volume create)
cleanup() {
  if [[ -n ${id:-} ]]; then "$engine" rm -f "$id" >/dev/null; fi
  "$engine" volume rm "$volume" >/dev/null
}
trap cleanup EXIT
export DOCUMENTS_MASTER_PASSWORD="temporary-$volume"
mount=(-v "$volume:/usr/src/app/db:rw")
"$engine" run --pull=never --network none --rm "${mount[@]}" "$image" init
if "$engine" run --pull=never --network none --rm "${mount[@]}" "$image" init 2>/dev/null; then
  echo "Initialization accepted a non-empty database" >&2
  exit 1
fi
id=$("$engine" run --pull=never --network none -d -e DOCUMENTS_MASTER_PASSWORD "${mount[@]}" "$image")
wait_ready() {
  for _ in {1..25}; do
    if "$engine" exec "$id" sh health.sh >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  "$engine" logs "$id" >&2
  return 1
}
wait_ready
test "$("$engine" exec "$id" node -p "require('./package.json').version")" = "$version"
test "$("$engine" exec "$id" node -p 'process.versions.node')" = "$(jq -r '.nodeVersion' delivery.json)"
"$engine" exec -i "$id" node - write < scripts/test-web.cjs
"$engine" stop -t 35 "$id" >/dev/null
"$engine" start "$id" >/dev/null
wait_ready
"$engine" exec -i "$id" node - read < scripts/test-web.cjs
