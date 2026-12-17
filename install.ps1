# Install opencode+ into the official OpenCode config directory on Windows.
# Run from PowerShell:  .\install.ps1
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$config = if ($env:OPENCODE_CONFIG_DIR) { $env:OPENCODE_CONFIG_DIR } else { Join-Path $env:USERPROFILE ".config\opencode" }
$target = Join-Path $config "plugins\opencode-plus"

New-Item -ItemType Directory -Force -Path $target | Out-Null
$files = @("server.js", "tui.js", "definition.js", "memory.js", "shared-session.js", "rag.ts", "package.json", "README.md", "install.sh", "install.ps1")
foreach ($file in $files) {
  Copy-Item -Force (Join-Path $root $file) $target
}

$gui = Join-Path $target "gui"
$locales = Join-Path $gui "locales"
New-Item -ItemType Directory -Force -Path $locales | Out-Null
Copy-Item -Force (Join-Path $root "gui\*.js") $gui
Copy-Item -Force (Join-Path $root "gui\plugin.toml") $gui
Copy-Item -Force (Join-Path $root "gui\locales\*.json") $locales

# OpenCode Desktop (Rune) keeps its user data under %APPDATA%\rune-opencode on Windows.
$appData = if ($env:APPDATA) { $env:APPDATA } else { Join-Path $env:LOCALAPPDATA "" }
$desktop = Join-Path $appData "rune-opencode\plugins\opencode-plus"
$desktopGui = Join-Path $desktop "locales"
New-Item -ItemType Directory -Force -Path $desktopGui | Out-Null
Copy-Item -Force (Join-Path $root "gui\*.js") $desktop
Copy-Item -Force (Join-Path $root "gui\plugin.toml") $desktop
Copy-Item -Force (Join-Path $root "gui\locales\*.json") $desktopGui

Write-Host "Installed to: $target"
Write-Host "Desktop plugin: $desktop"
Write-Host "Restart OpenCode, then try /memory, /docs, /projects and /shared."
