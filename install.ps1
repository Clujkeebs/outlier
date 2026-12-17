# Outlier installer for Windows. No Node or npm needed.
#   irm https://raw.githubusercontent.com/Clujkeebs/outlier/main/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$home2 = if ($env:OUTLIER_HOME) { $env:OUTLIER_HOME } else { Join-Path $env:USERPROFILE '.outlier' }
$app = Join-Path $home2 'app'
$bin = Join-Path $home2 'bin'
New-Item -ItemType Directory -Force -Path $home2, $bin | Out-Null

$node = $null
$cmd = Get-Command node -ErrorAction SilentlyContinue
if ($cmd) { $major = [int](& node -p "process.versions.node.split('.')[0]"); if ($major -ge 18) { $node = $cmd.Source } }
if (-not $node) {
  Write-Host 'Node.js not found, downloading a private copy (about 30 MB)...'
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $base = 'https://nodejs.org/dist/latest-v22.x'
  $sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
  $file = ([regex]::Match($sums, "node-v[0-9.]+-win-$arch\.zip")).Value
  $zip = Join-Path $env:TEMP $file
  Invoke-WebRequest "$base/$file" -OutFile $zip -UseBasicParsing
  $nodeDir = Join-Path $home2 'node'
  if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
  Expand-Archive $zip -DestinationPath $home2 -Force
  Rename-Item (Join-Path $home2 ($file -replace '\.zip$','')) 'node'
  $node = Join-Path $nodeDir 'node.exe'
}

Write-Host 'Downloading Outlier...'
$tgz = Join-Path $env:TEMP 'outlier.tgz'
Invoke-WebRequest 'https://codeload.github.com/Clujkeebs/outlier/tar.gz/refs/heads/main' -OutFile $tgz -UseBasicParsing
if (Test-Path $app) { Remove-Item -Recurse -Force $app }
New-Item -ItemType Directory -Force -Path $app | Out-Null
tar -xzf $tgz -C $app --strip-components=1

Set-Content -Path (Join-Path $bin 'outlier.cmd') -Value "@echo off`r`n`"$node`" `"$app\bin\outlier.js`" %*"
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath -notlike "*$bin*") { [Environment]::SetEnvironmentVariable('Path', "$userPath;$bin", 'User'); Write-Host 'Added Outlier to your PATH. Open a new terminal window.' }
Write-Host ''
Write-Host 'Installed! Open a new terminal and type: outlier'
