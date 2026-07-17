[CmdletBinding()]
param(
  [string]$SshHost = ($env:OCI_SSH_HOST ?? 'opc@159.54.184.44'),
  [string]$KeyPath = ($env:OCI_SSH_KEY ?? "$HOME/.ssh/oci_new"),
  [string]$RemoteDir = '/opt/n8n/all-flights-mcp',
  [string]$ComposeDir = '/opt/n8n',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
function Step($message) { Write-Host "==> $message" -ForegroundColor Cyan }

$repoDir = $PSScriptRoot
$ssh = @('-i', $KeyPath, '-o', 'StrictHostKeyChecking=accept-new')

function Invoke-Ssh([string]$RemoteCommand) {
  & ssh @ssh $SshHost $RemoteCommand
  if ($LASTEXITCODE -ne 0) {
    throw "Remote command failed with exit code $LASTEXITCODE"
  }
}

if ($DryRun) {
  Write-Host "Would copy $repoDir to ${SshHost}:$RemoteDir"
  Write-Host 'Would build all-flights-mcp, reload Caddy, verify authentication, and register tools.'
  return
}

Step 'Ensuring remote directory'
Invoke-Ssh "sudo mkdir -p $RemoteDir && sudo chown `$(id -un):`$(id -gn) $RemoteDir"

Step 'Copying service source'
Push-Location $repoDir
try {
  tar -c -f - `
    Dockerfile package.json package-lock.json tsconfig.json eslint.config.js src deploy |
    ssh @ssh $SshHost "tar -x -C $RemoteDir"
  if ($LASTEXITCODE -ne 0) {
    throw "Source copy failed with exit code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}

Step 'Configuring Compose, Caddy, and Key Vault'
Invoke-Ssh "sudo sed -i 's/\r`$//' $RemoteDir/deploy/oci/*.sh && sudo sh $RemoteDir/deploy/oci/install-host.sh $ComposeDir $RemoteDir"

Step 'Building and starting federated flight MCP'
Invoke-Ssh "cd $ComposeDir && sudo docker compose up -d --build google-flights-mcp all-flights-mcp caddy"

Step 'Reloading Caddy'
Invoke-Ssh "cd $ComposeDir && sudo docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile"

Step 'Checking protected endpoint'
Invoke-Ssh "sudo sh $RemoteDir/deploy/oci/healthcheck.sh $ComposeDir"

Step 'Registering tools with HomeAssistant'
Invoke-Ssh "sudo sh $RemoteDir/deploy/oci/register-agent.sh $ComposeDir $RemoteDir"

Write-Host 'Federated flight MCP is running.' -ForegroundColor Green
