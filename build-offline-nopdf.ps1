$ErrorActionPreference = "Stop"

# Verification uses Node.js; fail before generating output if it is unavailable.
$null = Get-Command node -ErrorAction Stop

$root = $PSScriptRoot
$sourceHtmlPath = Join-Path $root "index.html"
$outputFileName = "twd20.html"
$outputHtmlPath = Join-Path $root $outputFileName

function Read-SourceText {
  param([Parameter(Mandatory = $true)][string]$Path)

  # Windows checkouts use CRLF and Linux checkouts LF; normalize so both platforms
  # produce byte-identical embedded assets.
  return (Get-Content -Raw -Encoding UTF8 $Path) -replace "`r`n", "`n"
}

function Get-Base64TextDataUrl {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$MimeType
  )

  $content = Read-SourceText $Path
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($content)
  $base64 = [Convert]::ToBase64String($bytes)
  return "data:$MimeType;base64,$base64"
}

function Get-Base64BinaryDataUrl {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$MimeType
  )

  $bytes = [System.IO.File]::ReadAllBytes($Path)
  $base64 = [Convert]::ToBase64String($bytes)
  return "data:$MimeType;base64,$base64"
}

function Get-BinaryMimeType {
  param([Parameter(Mandatory = $true)][string]$Path)

  switch ([System.IO.Path]::GetExtension($Path).ToLowerInvariant()) {
    ".gif"   { return "image/gif" }
    ".jpeg"  { return "image/jpeg" }
    ".jpg"   { return "image/jpeg" }
    ".png"   { return "image/png" }
    ".svg"   { return "image/svg+xml" }
    ".webp"  { return "image/webp" }
    ".woff"  { return "font/woff" }
    ".woff2" { return "font/woff2" }
    ".ttf"   { return "font/ttf" }
    ".otf"   { return "font/otf" }
    default   { throw "build-offline-nopdf.ps1: unsupported binary asset type: $Path" }
  }
}

function Get-LocalAssetPath {
  param(
    [Parameter(Mandatory = $true)][string]$Reference,
    [string]$BaseDirectory = $root
  )

  $relativePath = ($Reference -split '[?#]', 2)[0]
  $relativePath = [Uri]::UnescapeDataString($relativePath).Replace('/', [System.IO.Path]::DirectorySeparatorChar)

  # Treat web-root references such as /assets/foo.webp as project-root relative.
  if ($relativePath.StartsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $relativePath = $relativePath.TrimStart([System.IO.Path]::DirectorySeparatorChar)
    $BaseDirectory = $root
  }

  $candidatePath = [System.IO.Path]::GetFullPath((Join-Path $BaseDirectory $relativePath))
  $rootPrefix = [System.IO.Path]::GetFullPath($root).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
  if (-not $candidatePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "build-offline-nopdf.ps1: local asset escapes the project directory: $Reference"
  }
  if (-not (Test-Path -LiteralPath $candidatePath -PathType Leaf)) {
    throw "build-offline-nopdf.ps1: referenced local asset is missing: $Reference"
  }
  return $candidatePath
}

function Get-CssUrlReference {
  param([Parameter(Mandatory = $true)][System.Text.RegularExpressions.Match]$Match)

  $reference = $Match.Groups["reference"].Value.Trim()
  if ($reference.Length -ge 2) {
    $first = $reference.Substring(0, 1)
    $last = $reference.Substring($reference.Length - 1, 1)
    if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
      $reference = $reference.Substring(1, $reference.Length - 2).Trim()
    }
  }
  return $reference
}

function Convert-CssLocalAssetsToDataUrls {
  param(
    [Parameter(Mandatory = $true)][string]$CssContent,
    [Parameter(Mandatory = $true)][string]$StylesheetPath
  )

  $stylesheetDirectory = Split-Path -Parent $StylesheetPath
  $cssUrlPattern = 'url\(\s*(?<reference>[^)]+?)\s*\)'
  $cssUrlMatches = [System.Text.RegularExpressions.Regex]::Matches(
    $CssContent,
    $cssUrlPattern,
    [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
  )

  foreach ($match in $cssUrlMatches) {
    $reference = Get-CssUrlReference -Match $match
    if (-not $reference) { continue }
    if ($reference -match '^(?:data:|https?:|//|#)' -or $reference.Contains('${')) { continue }

    $assetPath = Get-LocalAssetPath -Reference $reference -BaseDirectory $stylesheetDirectory
    $dataUrl = Get-Base64BinaryDataUrl -Path $assetPath -MimeType (Get-BinaryMimeType -Path $assetPath)
    $CssContent = $CssContent.Replace($match.Value, "url(`"$dataUrl`")")
  }

  # Do not silently generate an offline file whose stylesheet still depends on
  # a local file. This catches future theme/background/font assets automatically.
  $remainingLocalCssAssets = @(
    [System.Text.RegularExpressions.Regex]::Matches(
      $CssContent,
      $cssUrlPattern,
      [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    ) | Where-Object {
      $reference = Get-CssUrlReference -Match $_
      $reference -and
        $reference -notmatch '^(?:data:|https?:|//|#)' -and
        -not $reference.Contains('${')
    }
  )

  if ($remainingLocalCssAssets.Count -gt 0) {
    $missingAssets = ($remainingLocalCssAssets | ForEach-Object { Get-CssUrlReference -Match $_ } | Sort-Object -Unique) -join ", "
    throw "build-offline-nopdf.ps1: stylesheet local assets were not embedded: $missingAssets"
  }

  return $CssContent
}

function Get-StylesheetDataUrl {
  param([Parameter(Mandatory = $true)][string]$Path)

  $cssContent = Read-SourceText $Path
  $cssContent = Convert-CssLocalAssetsToDataUrls -CssContent $cssContent -StylesheetPath $Path
  $bytes = [System.Text.Encoding]::UTF8.GetBytes(($cssContent -replace "`r`n", "`n"))
  $base64 = [Convert]::ToBase64String($bytes)
  return "data:text/css;charset=utf-8;base64,$base64"
}

$html = Read-SourceText $sourceHtmlPath

# The downloadable sheet has no install flow. Keep its tab icon self-contained.
$html = $html -replace '(?m)^\s*<link rel="(?:manifest|apple-touch-icon)"[^>]*>', ''
$html = $html -replace '(?m)^\s*<script src="pwa\.js[^"]*" defer></script>', ''
$html = $html -replace '(?m)^\s*<script src="share-short\.js[^"]*" defer></script>', ''
$html = $html -replace '(?m)^\s*<button type="button" id="pwa-menu-btn"[^>]*>.*?</button>', ''
$html = $html -replace '(?m)^\s*<p id="legal-pwa-note"[^>]*>.*?</p>', ''
$faviconPng = Get-Base64BinaryDataUrl -Path (Get-LocalAssetPath "images/icon-192.png") -MimeType "image/png"
$html = $html.Replace('href="images/icon-192.png"', "href=`"$faviconPng`"")
$favicon = Get-Base64TextDataUrl -Path (Get-LocalAssetPath "images/icon-master.svg") -MimeType "image/svg+xml"
$html = $html.Replace('href="images/icon-master.svg"', "href=`"$favicon`"")

$html = $html.Replace(
  '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">',
  '<meta charset="UTF-8">'
)

# The generated offline bundle is intentionally downloadable and usable,
# but should not compete with the canonical web app in search results.
if (-not $html.Contains('<meta name="robots" content="noindex">')) {
  $html = $html.Replace(
    '<meta charset="UTF-8">',
    "<meta charset=`"UTF-8`">`r`n  <meta name=`"robots`" content=`"noindex`">"
  )
}

$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '^\s*<meta\s+(?:name="description"|property="og:[^"]+"|name="twitter:[^"]+")\s+content="[^"]*">\s*\r?\n?',
  '',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [System.Text.RegularExpressions.RegexOptions]::Multiline
)

$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '<!-- Google Analytics -->\s*(?:<script async src="https://www\.googletagmanager\.com/gtag/js\?id=G-M8L0F03EGD"></script>\s*)?<script>[\s\S]*?</script>\s*(?:<script src="analytics\.js(?:\?[^\"]*)?"></script>)?',
  '',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)

# Offline builds must not contain analytics hooks or analytics-only attributes.
$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '(?m)^(?:.*(?:window|globalScope)\.twAnalytics\?\..*|\s*resumeHpTracking\?\.\(\);)\r?\n?',
  ''
)
$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '\s+data-analytics-event="[^"]*"',
  '',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)

$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '<footer\b[^>]*class="[^"]*\bsite-footer\b[^"]*"[^>]*>[\s\S]*?</footer>',
  '',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)

$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '<div class="legal-modal-meta">[\s\S]*?</div>\s*</div>\s*<div class="legal-modal-dismiss">',
  @'
<div class="legal-modal-dismiss">
'@,
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)

# The online About module is lazy-loaded; the offline bundle must carry it locally.
$html = $html.Replace('</head>', '<script src="legal-about.js" defer></script></head>')

# The online site lazy-loads the SRD spell translations (the spell detail's "SRD 版"); the offline bundle carries them.
$html = $html.Replace('</head>', '<script src="spell-srd.generated.js" defer></script></head>')
$html = $html.Replace('</head>', '<script src="reference-book.generated.js" defer></script></head>')
# Likewise the bestiary data (BestiaryCatalog.load()).
$html = $html.Replace('</head>', '<script src="bestiary-data.generated.js" defer></script></head>')
# Likewise the SRD class text (the class page's "SRD 版").
$html = $html.Replace('</head>', '<script src="class-srd.generated.js" defer></script></head>')

# Likewise the magic item descriptions (MagicItemCatalog.getText).
$html = $html.Replace('</head>', '<script src="magic-item-text.generated.js" defer></script></head>')

# The offline bundle carries public class content only, even when a local build has a private content pack.
$privateClassContentTag = '<script src="class-content.private.generated.js" defer></script>'
if (-not $html.Contains($privateClassContentTag)) { throw "index.html is missing $privateClassContentTag" }
$html = $html.Replace($privateClassContentTag, '')

# Read the page's actual tags instead of maintaining a second, easily stale asset list.
$stylesheetTags = [System.Text.RegularExpressions.Regex]::Matches(
  $html,
  '<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="([^"]+)")[^>]*>',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)
foreach ($match in $stylesheetTags) {
  $reference = $match.Groups[1].Value
  if ($reference -match '^(?:data:|https?:|//)') { continue }
  $assetPath = Get-LocalAssetPath -Reference $reference
  $dataUrl = Get-StylesheetDataUrl -Path $assetPath
  $html = $html.Replace($match.Value, "<link rel=`"stylesheet`" href=`"$dataUrl`" data-offline-source=`"$reference`">")
}

$scriptTags = [System.Text.RegularExpressions.Regex]::Matches(
  $html,
  '<script\b(?=[^>]*\bsrc="([^"]+)")[^>]*>\s*</script>',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)

foreach ($match in $scriptTags) {
  $reference = $match.Groups[1].Value

  if ($reference -match '^(?:data:|https?:|//)') {
    continue
  }

  $assetPath = Get-LocalAssetPath -Reference $reference

  # Read the JavaScript source so local binary assets referenced from JS
  # (for example images/dice.webp) can also be embedded into the offline build.
  $scriptContent = Read-SourceText $assetPath

  # Analytics belongs only to the live website. Keep the offline bundle free
  # of tracking hooks, event names and analytics-only counters.
  $scriptContent = [System.Text.RegularExpressions.Regex]::Replace(
    $scriptContent,
    '(?m)^(?:.*(?:window|globalScope)\.twAnalytics\?\..*|\s*resumeHpTracking\?\.\(\);)\r?\n?',
    ''
  )
  $scriptContent = [System.Text.RegularExpressions.Regex]::Replace(
    $scriptContent,
    '(?m)^\s*(?:let analyticsRollCount = 0;|analyticsRollCount \+= 1;)\s*\r?\n?',
    ''
  )

  if ([System.IO.Path]::GetFileName($assetPath) -eq "share-dialog.js") {
    # Use the same attachment chooser, with only the public permanent URL option.
    $offlineHelpersPattern = '(?m)^function getShortShareUnavailableReason\(\) \{[\s\S]*?(?=^let shareDialogPending = false;)'
    if ([System.Text.RegularExpressions.Regex]::Matches($scriptContent, $offlineHelpersPattern).Count -ne 1) {
      throw "build-offline-nopdf.ps1: expected one short URL helper section; check share-dialog.js."
    }
    $scriptContent = [System.Text.RegularExpressions.Regex]::Replace($scriptContent, $offlineHelpersPattern, '')
    if (-not $scriptContent.Contains('const SHARE_OFFLINE_BUILD = false;')) {
      throw "build-offline-nopdf.ps1: missing offline share flag."
    }
    $scriptContent = $scriptContent.Replace('const SHARE_OFFLINE_BUILD = false;', 'const SHARE_OFFLINE_BUILD = true;')

    foreach ($copyText in @(
      'window.AppDialog.notify("連結已複製。", { tone: "success" });',
      '瀏覽器未允許自動複製，已選取連結，請手動複製。'
    )) {
      if (-not $scriptContent.Contains($copyText)) { throw "build-offline-nopdf.ps1: missing share copy to replace; check share-dialog.js: $copyText" }
    }
    # Match the offline feature set while keeping the website source copy intact.
    $scriptContent = $scriptContent.Replace(
      'window.AppDialog.notify("連結已複製。", { tone: "success" });',
      'window.AppDialog.notify("連結已複製，接收者需連網開啟 twd20.com；完全離線交換請使用 JSON。", { tone: "success" });'
    ).Replace(
      '瀏覽器未允許自動複製，已選取連結，請手動複製。',
      '已選取連結，請手動複製。接收者需連網開啟 twd20.com；完全離線交換請使用 JSON。'
    )

    if (-not $scriptContent.Contains('async function exitShareMode(event) {') -or
        -not $scriptContent.Contains('function closeShareModeGuideEntries(') -or
        -not $scriptContent.Contains('function lockShareModeIdentitySelects() {') -or
        -not $scriptContent.Contains('async function showShareLinkDialog(') -or
        $scriptContent.Contains('qrcode-generator.js') -or
        $scriptContent.Contains('twd20-url.ginglemisa.workers.dev/api/create')) {
      throw "build-offline-nopdf.ps1: offline sharing must retain the share mode lifecycle functions and the link dialog, and exclude the short URL API and QR library."
    }
  }

  # Remove the Quick Build PDF action by its value and its matching help line.
  if ([System.IO.Path]::GetFileName($assetPath).Equals("quick-build.js", [System.StringComparison]::OrdinalIgnoreCase)) {
    $scriptContent = $scriptContent -replace '(?m)^[ \t]*\{[^{}]*\bvalue:\s*"download-compact-pdf"[^{}]*\},?[ \t]*\n', ''
    $scriptContent = $scriptContent -replace '(?m)^[ \t]*<li>下載\s*PDF：[^<\n]*</li>[ \t]*\n', ''
  }

  # Keep the PDF prechecks (also used by tabletop mode), but replace the loader
  # so nothing tries to fetch the PDF runtime that this build leaves out.
  if ([System.IO.Path]::GetFileName($assetPath).Equals("pdf-launcher.js", [System.StringComparison]::OrdinalIgnoreCase)) {
    $pdfLoaderPattern = 'let\s+pdfExportLoaderPromise\s*=\s*null;[\s\S]*?function\s+buildPdfPrecheckMessages\(\)\s*\{'
    if ([System.Text.RegularExpressions.Regex]::Matches($scriptContent, $pdfLoaderPattern).Count -ne 1) {
      throw "build-offline-nopdf.ps1: expected one PDF loader section to replace; check pdf-launcher.js."
    }
    $scriptContent = [System.Text.RegularExpressions.Regex]::Replace(
      $scriptContent,
      $pdfLoaderPattern,
      [System.Text.RegularExpressions.MatchEvaluator]{ param($pdfLoaderMatch) @'
async function ensurePdfExportReady() {
  throw new Error("此離線精簡版不包含 PDF 匯出功能");
}

function buildPdfPrecheckMessages() {
'@ }
    )
  }

  $embeddedBinaryReferences = [System.Text.RegularExpressions.Regex]::Matches(
    $scriptContent,
    '(?<quote>["''`])(?<binaryReference>(?!data:|https?:|//)[^"''`]*?\.(?:gif|jpeg|jpg|png|svg|webp)(?:\?[^"''`]*)?)(?<endquote>["''`])',
    [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
  )

  foreach ($binaryMatch in $embeddedBinaryReferences) {
    if ($binaryMatch.Groups["quote"].Value -ne $binaryMatch.Groups["endquote"].Value) {
      continue
    }

    $binaryReference = $binaryMatch.Groups["binaryReference"].Value

    # Remove query/hash before resolving the actual local file.
    $binaryAssetPath = Get-LocalAssetPath -Reference $binaryReference -BaseDirectory (Split-Path -Parent $assetPath)
    $binaryMimeType = Get-BinaryMimeType -Path $binaryAssetPath
    $binaryDataUrl = Get-Base64BinaryDataUrl `
      -Path $binaryAssetPath `
      -MimeType $binaryMimeType

    $queryOrHash = ""

    if ($binaryReference -match '^(.*?)([?#].*)$') {
      $queryOrHash = $Matches[2]
    }

    if ($queryOrHash) {
      # Data URLs cannot use the original URL query in the same way.
      # Convert it to a fragment so cache-busting expressions such as:
      # images/dice.webp?roll=${++rollSequence}
      # remain unique without breaking the Data URL.
      if ($queryOrHash.StartsWith("?")) {
        $queryOrHash = "#" + $queryOrHash.Substring(1)
      }
    }

    $replacement = $binaryDataUrl + $queryOrHash

    $scriptContent = $scriptContent.Replace(
      $binaryMatch.Groups["binaryReference"].Value,
      $replacement
    )
  }

  $scriptBase64 = [Convert]::ToBase64String(
    [System.Text.Encoding]::UTF8.GetBytes(($scriptContent -replace "`r`n", "`n"))
  )

  $scriptDataUrl = "data:text/javascript;charset=utf-8;base64,$scriptBase64"

  # Scripts moved out of index.html run in place without defer; keep each tag's timing.
  $scriptAttributes = $match.Value -replace '\bsrc="[^"]*"', ''
  $deferAttribute = if ($scriptAttributes -match '\bdefer\b') { "defer " } else { "" }

  $html = $html.Replace(
    $match.Value,
    "<script $($deferAttribute)src=`"$scriptDataUrl`" data-offline-source=`"$reference`"></script>"
  )
}

$imageTags = [System.Text.RegularExpressions.Regex]::Matches(
  $html,
  '<img\b(?=[^>]*\bsrc="([^"]+)")[^>]*>',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)
foreach ($match in $imageTags) {
  $reference = $match.Groups[1].Value
  if ($reference -match '^(?:data:|https?:|//)' -or $reference.Contains('${')) { continue }
  $assetPath = Get-LocalAssetPath -Reference $reference
  $dataUrl = Get-Base64BinaryDataUrl -Path $assetPath -MimeType (Get-BinaryMimeType -Path $assetPath)
  $replacementTag = $match.Value.Replace("src=`"$reference`"", "src=`"$dataUrl`" data-offline-source=`"$reference`"")
  $html = $html.Replace($match.Value, $replacementTag)
}

$iframeTags = [System.Text.RegularExpressions.Regex]::Matches(
  $html,
  '<iframe\b(?=[^>]*\bsrc="([^"]+)")[^>]*>\s*</iframe>',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)
foreach ($match in $iframeTags) {
  $reference = $match.Groups[1].Value
  if ($reference -match '^(?:data:|https?:|//)' -or $reference.Contains('${')) { continue }

  $assetPath = Get-LocalAssetPath -Reference $reference
  if ([System.IO.Path]::GetExtension($assetPath).ToLowerInvariant() -ne ".html") {
    throw "build-offline-nopdf.ps1: unsupported local iframe asset: $reference"
  }

  $embeddedHtml = Read-SourceText $assetPath
  $embeddedStylesheetTags = [System.Text.RegularExpressions.Regex]::Matches(
    $embeddedHtml,
    '<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="([^"]+)")[^>]*>',
    [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
  )
  foreach ($stylesheetMatch in $embeddedStylesheetTags) {
    $stylesheetReference = $stylesheetMatch.Groups[1].Value
    if ($stylesheetReference -match '^(?:data:|https?:|//)') { continue }
    $stylesheetPath = Get-LocalAssetPath -Reference $stylesheetReference -BaseDirectory (Split-Path -Parent $assetPath)
    $stylesheetDataUrl = Get-StylesheetDataUrl -Path $stylesheetPath
    $embeddedHtml = $embeddedHtml.Replace($stylesheetMatch.Value, "<link rel=`"stylesheet`" href=`"$stylesheetDataUrl`" data-offline-source=`"$stylesheetReference`">")
  }

  if ($reference -match '(?:[?&])embed(?:=|&|$)') {
    $embeddedHtml = [System.Text.RegularExpressions.Regex]::Replace(
      $embeddedHtml,
      '<html\b([^>]*)>',
      '<html$1 class="embed-mode">',
      [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    )
  }

  $iframeDataUrl = "data:text/html;charset=utf-8;base64,$([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes(($embeddedHtml -replace "`r`n", "`n"))))"
  $replacementTag = $match.Value.Replace("src=`"$reference`"", "src=`"$iframeDataUrl`" data-offline-source=`"$reference`"")
  $html = $html.Replace($match.Value, $replacementTag)
}

$html = [System.Text.RegularExpressions.Regex]::Replace(
  $html,
  '<button\b(?=[^>]*\bid="export-pdf-btn")[^>]*>[\s\S]*?</button>',
  @'
<button type="button" id="export-pdf-btn" class="tavern-dish" title="此離線精簡版不包含 PDF 匯出功能" disabled aria-disabled="true"><b class="tavern-dish__name">匯出 PDF</b><span class="tavern-dish__dots" aria-hidden="true"></span><span class="tavern-dish__note">離線版不提供</span></button>
'@,
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
)

$remainingLocalAssets = [System.Text.RegularExpressions.Regex]::Matches(
  $html,
  '(?:src|href)="(?!data:|https?:|//|#|javascript:|mailto:|tel:)([^"]+)"',
  [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
) | Where-Object { -not $_.Groups[1].Value.Contains('${') }
if ($remainingLocalAssets.Count -gt 0) {
  $missingAssets = ($remainingLocalAssets | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique) -join ", "
  throw "build-offline-nopdf.ps1: local assets were not embedded: $missingAssets"
}

# Analytics is online-only. Fail the build rather than silently shipping tracking code offline.
$analyticsMarkers = @(
  "analytics.js",
  "twAnalytics",
  "googletagmanager.com",
  "G-M8L0F03EGD",
  "play_session_qualified",
  "meaningful_interaction_40",
  "blank_character_sheet_download",
  "dice_used_10_plus"
)
foreach ($marker in $analyticsMarkers) {
  if ($html.Contains($marker)) {
    throw "build-offline-nopdf.ps1: analytics marker remained in offline output: $marker"
  }
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
# Text blocks in this script follow its own line endings; write LF on every platform.
$html = $html -replace "`r`n", "`n"
[System.IO.File]::WriteAllText($outputHtmlPath, $html, $utf8NoBom)
# Verify the generated artifact, including sharing code rewritten by this build.
@'
"use strict";

// Offline build verification. URL mocks do not verify device file permissions or storage.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(process.argv[2], "utf8");

assert.match(html, /<link rel="icon"[^>]*href="data:image\/svg\+xml;base64,/);
assert.match(html, /<link rel="icon"[^>]*href="data:image\/png;base64,/);
assert(!html.includes('rel="manifest"') && !html.includes('id="pwa-menu-btn"') && !html.includes('data-offline-source="pwa.js'));
assert(!html.includes("twd20-url.ginglemisa.workers.dev/api/create"));
assert(!html.includes("async function createShortShareUrl("));
for (const match of html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
  new vm.Script(match[1]);
}
const stateScripts = [
  "transformation.js", "tabletop-casting.js", "tabletop-resource-pools.js", "tabletop-rest.js",
  "tabletop-effects.js", "tabletop-display.js", "tabletop-condition-dialog.js", "tabletop-mode.js",
  "tabletop-avatar.js", "bestiary-viewer.js", "creature-dialog.js", "tabletop-states.js",
  "tabletop-druid.js"
];
let previousStateScript = -1;
for (const file of stateScripts) {
  const index = html.indexOf('data-offline-source="' + file + '?');
  assert(index > previousStateScript, file + " must be embedded in load order");
  previousStateScript = index;
}
// Check the actual embedded scripts after the offline rewrites.
let dialog, validation, quickBuild;
for (const match of html.matchAll(/<script\b[^>]*\bsrc="data:text\/javascript;charset=utf-8;base64,([^"]+)"[^>]*\bdata-offline-source="([^"]+)"/gi)) {
  const source = Buffer.from(match[1], "base64").toString("utf8");
  new vm.Script(source, { filename: match[2] });
  assert(!source.includes("twAnalytics") && !source.includes("resumeHpTracking"), match[2]);
  assert(!source.includes("twd20-url.ginglemisa.workers.dev/api/create") && !source.includes("qrcode-generator.js"), match[2]);
  if (match[2].split("?")[0] === "share-dialog.js") dialog = source;
  if (match[2].split("?")[0] === "character-validation.js") validation = source;
  if (match[2].split("?")[0] === "quick-build.js") quickBuild = source;
}

const completion = quickBuild?.match(/variant:\s*"quick-build-complete"[\s\S]*?confirmLabel:/)?.[0];
assert(completion && !/pdf/i.test(completion), "offline Quick Build must omit the PDF action and help line");
assert.match(completion, /value:\s*"share-card"/);
assert.match(completion, /value:\s*"first-table"/);
assert(dialog?.includes("const SHARE_OFFLINE_BUILD = true;"), "offline share dialog retained");
const script = new vm.Script(dialog);
const profile = vm.runInNewContext(validation + "\n({ CHARACTER_PROFILE_LIMITS, characterProfileLength })");
const paths = [
  "file:///C:/Characters/twd20.html?analytics=owner",
  "file:///home/player/twd20.html?analytics=owner",
  "file:///Users/player/My%20Characters/twd20.html?analytics=owner",
  "file:///storage/emulated/0/Download/twd20.html?analytics=owner",
  "file:///private/var/mobile/Containers/Data/Application/example/twd20.html?analytics=owner",
  "content://com.android.externalstorage.documents/document/primary%3ADownload%2Ftwd20.html?analytics=owner"
];

(async () => {
  for (const base of paths) {
    let copied = "";
    let confirmed = false;
    let replaced = "";
    let reloads = 0;
    let toast = "";
    let attach = false;
    const elements = [];
    const makeElement = tag => {
      const element = {
        tag, dataset: {}, listeners: {}, selected: false,
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        setAttribute() {}, removeAttribute() {}, append() {}, appendChild() {}, focus() {},
        addEventListener(type, listener) { this.listeners[type] = listener; },
        select() { this.selected = true; },
        setSelectionRange() { this.selected = true; }
      };
      elements.push(element);
      return element;
    };
    const openLinkDialog = async () => {
      elements.length = 0;
      await context.copyShareUrl();
      return {
        input: elements.find(element => element.className === "share-link__url"),
        copyButton: elements.find(element => element.textContent === "複製連結")
      };
    };
    const context = vm.createContext({
      URL,
      SHARE_MODE: false,
      location: { href: `${base}#s2=original`, reload() { reloads++; } },
      history: { replaceState(_state, _title, url) { replaced = url; } },
      ...profile,
      document: {
        getElementById(id) {
          const fields = { "character-story": "沿著河岸長大", "character-appearance": "灰眼" };
          return { value: attach ? fields[id] : "" };
        },
        createElement: makeElement, createTextNode: text => text
      },
      navigator: { clipboard: { async writeText(value) { copied = value; } } },
      TABLETOP_AVATAR_STORAGE_KEY: "dnd.tabletopAvatar.v1",
      isValidTabletopAvatar(value) { return Boolean(value); },
      validateCharacterState() {},
      assertCharacterJsonSize() {},
      collectShareState() { return { str: "17" }; },
      async encodeStateToHash(data) {
        assert.equal(data.str, "17");
        assert.equal(data["character-appearance"], attach ? "灰眼" : undefined);
        assert.equal(data["character-story"], undefined, "unchecked story stays out of the URL");
        assert.equal(data.__shareAttachments?.avatar, attach ? "encoded-avatar" : undefined);
        assert.equal(data.__shareAttachments?.journal.entries.length, attach ? 1 : undefined);
        return "#s2=current";
      },
      window: {
        dndStorage: { getItem() { return attach ? "stored-avatar" : null; } },
        WorkspaceCharacters: { getActive() { return attach ? { id: "owner" } : null; } },
        TabletopAvatar: { async prepareForShare() { return "encoded-avatar"; } },
        AdventureJournal: { async countPages() { return 1; } },
        WorkspaceBackup: { async readJournal() { return { book: { entries: [{}] } }; } },
        AppDialog: {
        notify(message) { toast = message; },
        async requestDecision() { return confirmed; },
        async showContent(options) {
          let result;
          options.renderContent(makeElement("div"), { close(value) { result = value; options.onClose?.(value); } });
          if (options.variant === "share-character") {
            await Promise.resolve();
            const checks = elements.filter(element => element.type === "checkbox");
            const choices = elements.find(element => element.className === "share-dialog__attachments");
            assert.equal(choices.hidden, !attach, "hide the entire empty attachment list");
            if (attach) {
              assert.deepEqual(checks.map(check => check.checked), [true, true, false, false]);
              assert(checks.every(check => !check.disabled));
              checks[1].checked = false;
              checks[2].checked = checks[3].checked = true;
            }
            assert(!elements.some(element => element.textContent === "建立短網址"));
            await elements.find(element => element.className === "share-dialog__option").listeners.click();
          }
          return result;
        }
      } }
    });
    script.runInContext(context);
    let { input, copyButton } = await openLinkDialog();
    assert.equal(input.value, "https://twd20.com/#s2=current", base);
    assert.equal(copied, "", "opening the dialog copies nothing");
    assert(!elements.some(element => element.className === "share-link__qr"), "offline has no QR code");
    await copyButton.listeners.click();
    assert.equal(copied, "https://twd20.com/#s2=current", base);
    assert.match(toast, /^連結已複製，接收者需連網/);
    context.navigator.clipboard.writeText = async () => { throw new Error("clipboard denied"); };
    attach = true;
    ({ input, copyButton } = await openLinkDialog());
    await copyButton.listeners.click();
    assert.equal(input.selected, true, "manual copy fallback selects the link");
    assert.match(toast, /^已選取連結，請手動複製。接收者需連網/);
    context.SHARE_MODE = true;
    await openLinkDialog();
    assert.equal(elements.length, 0, "sharing disabled in share mode");
    await context.exitShareMode({ preventDefault() {} });
    assert.equal(replaced, "", "cancel does not navigate");
    assert.equal(reloads, 0);
    confirmed = true;
    await context.exitShareMode({ preventDefault() {} });
    assert.equal(replaced, base, "exit preserves current path");
    assert.equal(reloads, 1);
    assert.equal(context.SHARE_MODE, true, "autosave remains blocked until reload");
  }
  console.log("Offline sharing: syntax, no short URL API, six URL forms, clipboard fallback, share guard and confirmed exit passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
'@ | & node - $outputHtmlPath
if ($LASTEXITCODE -ne 0) {
  throw "build-offline-nopdf.ps1: offline build verification failed."
}
Write-Output "Generated and verified: $outputHtmlPath"
