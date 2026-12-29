# Run from the repository root. The QA app has its own profile, mutex and installer registration.
param([switch]$SkipBuild)

$ErrorActionPreference='Stop'
$qaRoot=Join-Path (Get-Location).Path 'src-tauri/target/desktop-qa'
$regKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PaperlightQA050'
$version=(Get-Content -LiteralPath 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (Test-Path -LiteralPath $regKey) { throw 'A QA installation is already registered' }
if (!$SkipBuild) {
  & .\node_modules\.bin\tauri.cmd build --bundles nsis --no-sign --config (Resolve-Path 'tests/desktop/tauri.qa.json').Path
  if ($LASTEXITCODE -ne 0) { throw 'Tauri build failed' }
}
$nsis=(Resolve-Path 'src-tauri/target/release/nsis/x64/installer.nsi').Path
$script=[IO.File]::ReadAllText($nsis)
foreach ($def in @('!define MANUFACTURER "PaperlightQA050"','!define PRODUCTNAME "PaperlightQA050"','!define MAINBINARYNAME "paperlight-qa050"','!define BUNDLEID "app.paperlight.qa050"')){ if(!$script.Contains($def)){throw "Invalid isolation $def"} }
if ($script -match 'APP_ASSOCIATE|APP_UNASSOCIATE|app\.paperlight\.editor') {throw 'Contains production registrations'}
$setup=(Resolve-Path "src-tauri/target/release/bundle/nsis/PaperlightQA050_${version}_x64-setup.exe").Path
$dest=Join-Path $qaRoot 'installed'
if(Get-Process 'paperlight-qa050' -ErrorAction SilentlyContinue){throw 'QA running'}
if (Test-Path -LiteralPath (Join-Path $dest 'paperlight-qa050.exe')) {throw 'QA directory is occupied'}
$run=Start-Process -FilePath $setup -ArgumentList @('/S','/NS',('/D=' + $dest)) -WindowStyle Hidden -PassThru
if (!$run.WaitForExit(50000)) {throw 'Installer timed out'}
if($run.ExitCode -ne 0){throw "Installer exit $($run.ExitCode)"}
$bin=Join-Path $dest 'paperlight-qa050.exe'
try {
  $info=(Get-Item -LiteralPath $bin).VersionInfo
  if ($info.ProductName -ne 'PaperlightQA050' -or $info.ProductVersion -ne $version) {throw 'Wrong app or version'}
  # Tauri temporarily patches the bundle type while makensis is running.
  node tests/desktop/verify-install.mjs $bin
  if ($LASTEXITCODE -ne 0) {throw 'Installed binary mismatch'}
  node tests/desktop/run.mjs $bin
  if ($LASTEXITCODE -ne 0) {throw 'WebView2 regression failed'}
} finally {
  $entry=Get-ItemProperty -LiteralPath $regKey
  if ($entry.InstallLocation.Trim('"') -ne $dest -or $entry.DisplayName -ne 'PaperlightQA050') { throw 'Not the isolated QA installation' }
  if (Get-Process 'paperlight-qa050' -ErrorAction SilentlyContinue) {throw 'QA is running'}
  $bin=Join-Path $dest 'paperlight-qa050.exe'
  if ((Get-Item -LiteralPath $bin).VersionInfo.ProductName -ne 'PaperlightQA050'){throw 'Unexpected app'}
  $uninstall=Join-Path $dest 'uninstall.exe'
  $un=Start-Process -FilePath $uninstall -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  if ($un.ExitCode -ne 0) { throw 'Uninstall failed' }
  for ($i=0; $i -lt 40 -and (Test-Path -LiteralPath $regKey); $i++){Start-Sleep -Milliseconds 250}
  if ((Test-Path -LiteralPath $regKey) -or (Test-Path -LiteralPath $bin)) {throw 'Incomplete uninstall'}
  Write-Host 'PASS  QA uninstall'
}
