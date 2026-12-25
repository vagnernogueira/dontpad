#!/bin/sh
set -eu
cd /usr/src/app
awk '$5 == "/usr/src/app/db" && $6 ~ /^rw(,|$)/ { found=1 } END { exit !found }' /proc/self/mountinfo || {
    echo 'O banco exige uma montagem de leitura e escrita em /usr/src/app/db.' >&2
    exit 1
}
unset YPERSISTENCE
export YJS_DB_PATH="$PWD"/db/yjs-data DOCUMENT_LOCKS_FILE="$PWD"/db/document-locks.json DOCUMENT_METADATA_FILE="$PWD"/db/document-metadata.json
case "${1:-}" in
    init) exec node init-db.cjs ;;
    serve)
        : "${DOCUMENTS_MASTER_PASSWORD:?Defina DOCUMENTS_MASTER_PASSWORD}"
        exec /usr/bin/supervisord -c /etc/supervisord.conf
        ;;
    nginx)
        # Only publish static files once the backend has opened the existing store.
        until wget -T 2 -q -O /dev/null http://127.0.0.1:1234/api/health; do sleep 1; done
        exec /usr/sbin/nginx -g 'daemon off;'
        ;;
    *) echo 'Use serve ou init.' >&2; exit 1 ;;
esac
