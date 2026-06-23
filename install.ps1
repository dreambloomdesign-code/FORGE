param(
  [string]$CodexHome = $env:CODEX_HOME,
  [switch]$SkipNpm,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

if (-not $CodexHome) {
  $CodexHome = Join-Path $HOME ".codex"
}

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PluginSrc = Join-Path $Root "cowart-plugin"
$SkillSrc = Join-Path $Root "skills\cowart-fast-annotated-imagegen"
$PluginDst = Join-Path $CodexHome "plugins\cache\personal\cowart\0.1.2"
$SkillDst = Join-Path $CodexHome "skills\cowart-fast-annotated-imagegen"
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"

function Copy-Tree($From, $To) {
  if ($DryRun) {
    Write-Host "[dry-run] copy $From -> $To"
    return
  }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $To) | Out-Null
  if (Test-Path $To) {
    $Backup = "$To.backup-$Stamp"
    Move-Item -LiteralPath $To -Destination $Backup
    Write-Host "Backed up existing path to $Backup"
  }
  Copy-Item -Recurse -Force -Path $From -Destination $To
}

if (-not (Test-Path $PluginSrc)) {
  throw "Missing cowart-plugin folder: $PluginSrc"
}
if (-not (Test-Path $SkillSrc)) {
  throw "Missing skill folder: $SkillSrc"
}

Copy-Tree $PluginSrc $PluginDst
Copy-Tree $SkillSrc $SkillDst

if (-not $SkipNpm) {
  if ($DryRun) {
    Write-Host "[dry-run] npm install in $PluginDst"
  } else {
    Push-Location $PluginDst
    try {
      npm install
    } finally {
      Pop-Location
    }
  }
}

Write-Host "FORGE installed."
Write-Host "Cowart plugin: $PluginDst"
Write-Host "Codex skill: $SkillDst"
Write-Host "Open a Codex project and ask: Open the Cowart canvas for this project."

