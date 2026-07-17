#!/bin/sh
set -eu

compose_dir=${1:-/opt/n8n}
service_dir=${2:-/opt/n8n/all-flights-mcp}

set -a
. "$compose_dir/all-flights-mcp.env"
set +a

n8n_container=$(cd "$compose_dir" && docker compose ps -q n8n)
test -n "$n8n_container"

docker exec -i \
  -e "ALL_FLIGHTS_MCP_TOKEN=$ALL_FLIGHTS_MCP_TOKEN" \
  "$n8n_container" node - < "$service_dir/deploy/oci/register-agent.mjs"
