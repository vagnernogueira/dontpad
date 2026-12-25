#!/bin/sh
set -eu
wget -q -T 2 -O - http://127.0.0.1/api/health | grep -Fxq '{"status":"ok"}'
wget -q -T 2 -O - http://127.0.0.1/ | grep -Fq 'id="app"'
