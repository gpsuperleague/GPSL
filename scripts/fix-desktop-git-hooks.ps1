$repo = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $repo ".git"))) { $repo = $PSScriptRoot }
Set-Location $repo
$hookDir = "C:\Users\Rotav\.cursor\agent-hooks\RDpcR1BTTF9DdXJzb3I"
$gitHooks = Join-Path $repo ".git\hooks"
$sh = $null
foreach ($cand in @("C:\Program Files\Git\bin\sh.exe","C:\Program Files (x86)\Git\bin\sh.exe")) {
  if (Test-Path $cand) { $sh = $cand; break }
}
$shebang = if ($sh) { "#!$($sh -replace '\\','/')" } else { "#!/bin/sh" }
$stub = @"
$shebang
# GPSL Desktop-safe no-op.
exit 0
"@
New-Item -ItemType Directory -Force -Path $hookDir | Out-Null
New-Item -ItemType Directory -Force -Path $gitHooks | Out-Null
foreach ($name in @("prepare-commit-msg","commit-msg","pre-commit","pre-push")) {
  Set-Content -Path (Join-Path $hookDir $name) -Value $stub -Encoding ascii
  Set-Content -Path (Join-Path $gitHooks $name) -Value $stub -Encoding ascii
}
git config --local --unset-all core.hooksPath 2>$null
git config --local core.hooksPath ".git/hooks"
Write-Host "Fixed: core.hooksPath -> .git/hooks"
Write-Host "Try your Desktop commit again."
