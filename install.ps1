# VS POKECODE Installer (Windows PowerShell)
param(
  [string]$Target = "all",
  [switch]$NoHooks,
  [switch]$NoVsCode,
  [switch]$Local
)

$ErrorActionPreference = "Stop"
$Repo = "pheonix14/vs-pokecode"

Write-Host "==> Installing VS POKECODE..." -ForegroundColor Cyan

# 1. Verify Node.js >= 18
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js (>= 18) is required. Install it from https://nodejs.org/ and re-run."
  exit 1
}

$nodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 18) {
  Write-Error "Node.js >= 18 is required (found $(node -v))."
  exit 1
}
Write-Host "    Node.js $(node -v) detected."

$localRoot = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }

# 2. Install global CLI via npm (zero native deps, pre-bundled bin/pokecode.js)
if ($Local) {
  if (-not (Test-Path (Join-Path $localRoot "package.json"))) {
    Write-Error "-Local specified, but package.json was not found in $localRoot."
    exit 1
  }
  Write-Host "    Installing CLI globally from local folder ($localRoot)..."
  npm install -g $localRoot
} else {
  Write-Host "    Installing CLI globally via npm..."
  npm install -g "https://github.com/$Repo/archive/refs/heads/master.tar.gz"
}
if ($LASTEXITCODE -ne 0) {
  Write-Error "npm install -g failed with exit code $LASTEXITCODE"
  exit 1
}

# 3. Enable terminal hooks across PowerShell, CMD, and Git Bash (if detected)
if (-not $NoHooks) {
  $pokeCmd = Get-Command pokecode -ErrorAction SilentlyContinue
  if (-not $pokeCmd) {
    $npmBin = Join-Path $env:APPDATA "npm"
    if (Test-Path (Join-Path $npmBin "pokecode.cmd")) {
      $env:PATH = "$npmBin;$env:PATH"
      $pokeCmd = Get-Command pokecode -ErrorAction SilentlyContinue
    }
  }
  if ($pokeCmd) {
    Write-Host "    Configuring terminal hooks and target filter ($Target)..."
    & $pokeCmd.Source on "--target=$Target"
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "pokecode on returned exit code $LASTEXITCODE; run 'pokecode on' manually."
    }
  } else {
    Write-Warning "pokecode binary not yet on PATH; open a new terminal and run 'pokecode on'."
  }
}

# 4. Optionally install latest VS Code extension (.vsix)
if (-not $NoVsCode -and (Get-Command code -ErrorAction SilentlyContinue)) {
  if ($Local) {
    $localVsix = Get-ChildItem -Path $localRoot -Filter "vs-pokecode-*.vsix" -ErrorAction SilentlyContinue |
      Sort-Object {
        if ($_.BaseName -match '(\d+\.\d+\.\d+)') { [version]$matches[1] } else { [version]'0.0.0' }
      } -Descending |
      Select-Object -First 1
    if ($localVsix) {
      code --install-extension $localVsix.FullName --force | Out-Null
      if ($LASTEXITCODE -eq 0) {
        Write-Host "    VS Code extension installed from $($localVsix.Name)." -ForegroundColor Green
      } else {
        Write-Warning "code --install-extension exited with code $LASTEXITCODE"
      }
    } else {
      Write-Warning "No local vs-pokecode-*.vsix found in $localRoot; run 'npm run package' first or omit -Local."
    }
  } else {
    try {
      $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "pokecode-installer" }
      $asset = $release.assets | Where-Object { $_.name -like "*.vsix" } | Select-Object -First 1
      if ($asset) {
        $tmpVsix = Join-Path $env:TEMP $asset.name
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $tmpVsix
        code --install-extension $tmpVsix --force | Out-Null
        $codeExit = $LASTEXITCODE
        Remove-Item $tmpVsix -Force -ErrorAction SilentlyContinue
        if ($codeExit -eq 0) {
          Write-Host "    VS Code extension installed." -ForegroundColor Green
        } else {
          Write-Warning "code --install-extension exited with code $codeExit"
        }
      }
    } catch {
      Write-Warning "Could not install VS Code extension automatically: $_"
    }
  }
}

Write-Host ""
Write-Host "==> VS POKECODE installed successfully!" -ForegroundColor Green
Write-Host "    Open a new PowerShell, CMD, or Git Bash window (or run '. `$PROFILE' in PowerShell)."
Write-Host "    Try: pokecode filter"
Write-Host "    Or:  pokecode help"
Write-Host "    Or:  pokecode doctor"
