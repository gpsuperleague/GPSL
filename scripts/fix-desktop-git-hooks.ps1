# Fix GitHub Desktop commits broken by Cursor Cloud Agent hooks.
#
# What happens: each agent turn rewrites local core.hooksPath to
#   C:/Users/Rotav/.cursor/agent-hooks/<base64(workspace)>/
# (for D:\GPSL_Cursor that folder is RDpcR1BTTF9DdXJzb3I) and drops
# #!/bin/bash dispatchers. GitHub Desktop then fails with:
#   cannot spawn .../prepare-commit-msg: No such file or directory
# (the interpreter /bin/bash is what is missing — the file often exists).
#
# This script restores Desktop-safe #!/bin/sh no-ops and points hooksPath
# at .git/hooks. Optionally start -Watch to re-fix when Cursor rewrites.
param(
  [switch]$Watch
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repo ".git"))) { $repo = (Get-Location).Path }
Set-Location $repo

$agentDir = "C:\Users\Rotav\.cursor\agent-hooks\RDpcR1BTTF9DdXJzb3I"
$gitHooks = Join-Path $repo ".git\hooks"
$stubText = "#!/bin/sh`n# GPSL Desktop-safe no-op. Cursor agent bash hooks break GitHub Desktop.`nexit 0`n"
$bytes = [System.Text.Encoding]::ASCII.GetBytes($stubText)

function Write-Stub([string]$path) {
  if (Test-Path $path) { attrib -R $path 2>$null | Out-Null }
  $dir = Split-Path -Parent $path
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.File]::WriteAllBytes($path, $bytes)
  attrib +R $path 2>$null | Out-Null
}

function Repair-Hooks {
  foreach ($dir in @($gitHooks, $agentDir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    foreach ($name in @("prepare-commit-msg", "commit-msg", "pre-commit", "pre-push", ".dispatcher")) {
      Write-Stub (Join-Path $dir $name)
    }
  }
  git config --local --unset-all core.hooksPath 2>$null
  git config --local core.hooksPath ".git/hooks"
}

function Hooks-Are-Broken {
  $hp = git config --local --get core.hooksPath 2>$null
  if ($hp -and ($hp -match "agent-hooks")) { return $true }
  $probe = Join-Path $agentDir "prepare-commit-msg"
  if (Test-Path $probe) {
    $head = Get-Content $probe -TotalCount 1 -ErrorAction SilentlyContinue
    if ($head -match "bash") { return $true }
  }
  return $false
}

Repair-Hooks
Write-Host "Fixed."
Write-Host "  core.hooksPath -> .git/hooks"
Write-Host "  no-op stubs in .git/hooks AND Cursor agent-hooks (read-only)"
Write-Host "  Agent folder RDpcR1BTTF9DdXJzb3I = D:\GPSL_Cursor (Cursor encoding)"
Write-Host "Try your Desktop commit again."

if (-not $Watch) { exit 0 }

Write-Host "Watching for Cursor rewrites (Ctrl+C to stop)..."
while ($true) {
  Start-Sleep -Seconds 2
  if (Hooks-Are-Broken) {
    Write-Host "$(Get-Date -Format 'HH:mm:ss') Cursor rewrote hooks — repairing..."
    Repair-Hooks
  }
}
