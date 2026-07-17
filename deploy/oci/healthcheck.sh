#!/bin/sh
set -eu

compose_dir=${1:-/opt/n8n}

set -a
. "$compose_dir/all-flights-mcp.env"
set +a

curl -fsS "https://flights.159-54-184-44.sslip.io/mcp" \
  --retry 8 \
  --retry-all-errors \
  --retry-delay 2 \
  -H "Authorization: Bearer $ALL_FLIGHTS_MCP_TOKEN" \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' |
  python3 -c 'import json,sys; data=json.load(sys.stdin); assert len(data["result"]["tools"]) == 4'

status=$(curl -sS -o /dev/null -w '%{http_code}' \
  "https://flights.159-54-184-44.sslip.io/mcp" \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
test "$status" = 401

echo "Authenticated MCP endpoint is healthy; unauthenticated requests are rejected."
