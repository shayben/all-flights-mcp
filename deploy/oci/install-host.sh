#!/bin/sh
set -eu

compose_dir=${1:-/opt/n8n}
service_dir=${2:-/opt/n8n/all-flights-mcp}
compose_file=$compose_dir/docker-compose.all-flights.yml
env_file=$compose_dir/all-flights-mcp.env
caddy_file=$compose_dir/Caddyfile

cp "$service_dir/deploy/oci/docker-compose.oci.yml" "$compose_file"
sed -i 's/\r$//' "$compose_dir/.env"

current_compose=$(sed -n 's/^COMPOSE_FILE=//p' "$compose_dir/.env" | tail -n 1)
if [ -z "$current_compose" ]; then
  current_compose='docker-compose.yml:docker-compose.override.yml'
fi
case ":$current_compose:" in
  *:docker-compose.all-flights.yml:*) ;;
  *)
    updated_compose="${current_compose}:docker-compose.all-flights.yml"
    if grep -q '^COMPOSE_FILE=' "$compose_dir/.env"; then
      sed -i "s|^COMPOSE_FILE=.*|COMPOSE_FILE=$updated_compose|" "$compose_dir/.env"
    else
      printf '\nCOMPOSE_FILE=%s\n' "$updated_compose" >> "$compose_dir/.env"
    fi
    ;;
esac

if ! grep -q '^flights\.159-54-184-44\.sslip\.io {' "$caddy_file"; then
  printf '\n' >> "$caddy_file"
  cat "$service_dir/deploy/oci/Caddyfile.snippet" >> "$caddy_file"
fi

if [ ! -s "$env_file" ]; then
  umask 077
  token=$(openssl rand -hex 32)
  cat > "$env_file" <<EOF
ALL_FLIGHTS_MCP_TOKEN=$token
MCP_BEARER_TOKEN=$token
MCP_TRANSPORT=http
HOST=0.0.0.0
PORT=3000
ITA_MCP_URL=http://itamx-mcp:8000/mcp
GOOGLE_FLIGHTS_MCP_URL=http://google-flights-mcp:8000/mcp/
PROVIDER_TIMEOUT_MS=60000
RESULT_CACHE_TTL_MS=3600000
EOF
fi
if ! grep -q '^GOOGLE_FLIGHTS_MCP_URL=' "$env_file"; then
  printf 'GOOGLE_FLIGHTS_MCP_URL=http://google-flights-mcp:8000/mcp/\n' >> "$env_file"
fi
chmod 600 "$env_file"

set -a
. "$compose_dir/.env"
. "$env_file"
set +a

if [ -z "${ALL_FLIGHTS_MCP_TOKEN:-}" ]; then
  echo "ALL_FLIGHTS_MCP_TOKEN is missing from $env_file" >&2
  exit 1
fi

vault_url=${KEYVAULT_URL:-${KV_VAULT_URL:-}}
if [ -z "$vault_url" ] || [ -z "${AZURE_TENANT_ID:-}" ] || \
   [ -z "${AZURE_CLIENT_ID:-}" ] || [ -z "${AZURE_CLIENT_SECRET:-}" ]; then
  echo "Key Vault service-principal settings are missing from $compose_dir/.env" >&2
  exit 1
fi

aad_token=$(
  curl -fsS -X POST \
    "https://login.microsoftonline.com/$AZURE_TENANT_ID/oauth2/v2.0/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode "client_id=$AZURE_CLIENT_ID" \
    --data-urlencode "client_secret=$AZURE_CLIENT_SECRET" \
    --data-urlencode 'scope=https://vault.azure.net/.default' \
    --data-urlencode 'grant_type=client_credentials' |
    python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
)

secret_body=$(printf '{"value":"%s"}' "$ALL_FLIGHTS_MCP_TOKEN")
curl -fsS -X PUT \
  "${vault_url%/}/secrets/mcp-all-flights-token?api-version=7.4" \
  -H "Authorization: Bearer $aad_token" \
  -H 'Content-Type: application/json' \
  --data "$secret_body" >/dev/null

echo "Host configuration and Key Vault secret are ready."
