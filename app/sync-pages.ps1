# Re-copy browser site HTML into app/pages/ (full UI copies, then we strip).
# Run from repo root:  powershell -File app/sync-pages.ps1
# Does NOT overwrite _app_mobile.css / _app_overlay.css (app layout layer).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root 'chat.html'))) {
  $root = $PSScriptRoot + '\..'
}
$root = (Resolve-Path $root).Path
$dest = Join-Path $root 'app\pages'
New-Item -ItemType Directory -Force -Path $dest | Out-Null

$skip = [regex]'^(admin_|tmp_|_totm)'
$htmlFiles = Get-ChildItem -Path $root -File -Filter '*.html' | Where-Object {
  $_.Name -notmatch $skip
}

function Rewrite-AppPage([string]$text) {
  $text = [regex]::Replace($text, '(?<=(?:href|src)=["''])(?!\.\./|https?:|/|#|data:|mailto:|javascript:)([^"''?#]+?\.(?:css|js|webmanifest|png|jpg|jpeg|gif|webp|svg|ico|mp4|json))', '../../$1')
  $text = [regex]::Replace($text, '(?<=(?:href|src)=["''])(?!\.\./|https?:|/)((?:images|sounds|fonts|supabase)/)', '../../$1')
  return $text
}

$copied = @()
foreach ($f in $htmlFiles) {
  $raw = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8
  $out = Rewrite-AppPage $raw

  # Always-on app hooks
  if ($out -notmatch 'data-gpsl-app-copy') {
    $out = $out -replace '<html([^>]*)>', '<html$1 data-gpsl-app-copy="1">'
    $out = $out -replace '<body([^>]*)>', '<body$1 data-gpsl-app-copy="1">'
  }

  # Phone-friendly viewport inside app iframe
  if ($out -match 'name="viewport"') {
    $out = [regex]::Replace(
      $out,
      '<meta\s+name="viewport"[^>]*>',
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1">'
    )
  } elseif ($out -match '<head[^>]*>') {
    $out = [regex]::Replace(
      $out,
      '(<head[^>]*>)',
      '$1`r`n  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1">'
    )
  }

  if ($out -notmatch '_app_overlay\.css') {
    if ($out -match '</head>') {
      $out = $out -replace '</head>', "  <link rel=`"stylesheet`" href=`"_app_overlay.css`">`r`n</head>"
    }
  }

  Set-Content -LiteralPath (Join-Path $dest $f.Name) -Value $out -Encoding UTF8 -NoNewline
  $copied += $f.Name
}

# Ensure overlay imports the shared mobile layer (create only if missing)
$overlayPath = Join-Path $dest '_app_overlay.css'
$mobilePath = Join-Path $dest '_app_mobile.css'
if (-not (Test-Path $mobilePath)) {
  Write-Warning "_app_mobile.css missing — restore from git / agent before relying on app layout"
}
if (-not (Test-Path $overlayPath)) {
  @(
    '/* App page copies — website nav replaced by the app shell tab bar */'
    '@import url("./_app_mobile.css");'
    ''
    'body[data-gpsl-app-copy] #nav,'
    'html[data-gpsl-app-copy] #nav {'
    '  display: none !important;'
    '}'
    ''
    'body[data-gpsl-app-copy] {'
    '  padding-top: 0 !important;'
    '}'
  ) | Set-Content -LiteralPath $overlayPath -Encoding UTF8
}

Write-Host ("Synced {0} pages → app/pages (kept _app_mobile.css / _app_overlay.css)" -f $copied.Count)
