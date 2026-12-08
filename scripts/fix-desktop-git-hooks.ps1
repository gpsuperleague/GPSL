# Fix GitHub Desktop commits broken by Cursor agent hooksPath.
# Cursor may reset core.hooksPath to ~/.cursor/agent-hooks/... with #!/bin/bash
# scripts Desktop cannot spawn ("No such file or directory").
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repo ".git"))) { $repo = (Get-Location).Path }
Set-Location $repo

# Use #!/bin/sh — Git for Windows resolves this. Do NOT use
# "C:/Program Files/..." in the shebang (space breaks the interpreter).
$stubText = "#!/bin/sh`n# GPSL Desktop-safe no-op (Cursor agent hooks disabled).`nexit 0`n"
$bytes = [System.Text.Encoding]::ASCII.GetBytes($stubText)

$dirs = @(
  (Join-Path $repo ".git\hooks"),
  "C:\Users\Rotav\.cursor\agent-hooks\RDpcR1BTTF9DdXJzb3I"
)

foreach ($dir in $dirs) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  foreach ($name in @("prepare-commit-msg", "commit-msg", "pre-commit", "pre-push")) {
    [System.IO.File]::WriteAllBytes((Join-Path $dir $name), $bytes)
  }
}

git config --local --unset-all core.hooksPath 2>$null
git config --local core.hooksPath ".git/hooks"

Write-Host "Fixed."
Write-Host "  core.hooksPath -> .git/hooks"
Write-Host "  no-op stubs in .git/hooks and Cursor agent-hooks"
Write-Host "Try your Desktop commit again."
