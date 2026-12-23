# Installs the app without questions, starts it, and uninstalls it again. Used by the release
# workflow. Do not run it where the app is installed: it would be removed.
param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference = 'Stop'

$setup = @(Get-Item (Join-Path $Folder '*-setup.exe'))
if ($setup.Count -ne 1) { throw "Expected one installer in $Folder, found $($setup.Count)" }
$name = $setup[0].Name -replace '_\d.*$', ''
$version = [regex]::Match($setup[0].Name, '_(\d+\.\d+\.\d+)_').Groups[1].Value
$home_ = Join-Path $env:LOCALAPPDATA $name
$library = Join-Path $env:LOCALAPPDATA 'com.lumindae.lumindeck\library.db'
$entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$name"
if (Test-Path $home_) { throw "$name is installed already" }

# Twice: the second time is what an update does.
foreach ($time in 1, 2) {
    $run = Start-Process $setup[0].FullName '/S' -Wait -PassThru
    if ($run.ExitCode -ne 0) { throw "The installer ended with $($run.ExitCode)" }
}
$listed = (Get-ItemProperty $entry).DisplayVersion
if ($listed -ne $version) { throw "Windows lists version $listed instead of $version" }
foreach ($file in 'lumindeck.exe', 'Third party licenses.txt', 'uninstall.exe') {
    if (-not (Test-Path (Join-Path $home_ $file))) { throw "$file was not installed" }
}

# A computer without a sound card still has to get as far as the window.
$app = Start-Process (Join-Path $home_ 'lumindeck.exe') -PassThru
$until = (Get-Date).AddSeconds(30)
do {
    Start-Sleep -Milliseconds 500
    $app.Refresh()
} until ($app.HasExited -or $app.MainWindowTitle -eq $name -or (Get-Date) -gt $until)
if ($app.HasExited) { throw "The app ended by itself with $($app.ExitCode)" }
if ($app.MainWindowTitle -ne $name) { throw "No window after 30 seconds: '$($app.MainWindowTitle)'" }
Start-Sleep 5
$app.Refresh()
if ($app.HasExited) { throw 'The app ended by itself soon after the start' }
[void]$app.CloseMainWindow()
if (-not $app.WaitForExit(15000)) { $app.Kill(); throw 'The app did not close' }
if (-not (Test-Path $library)) { throw 'The app made no library' }

Start-Process (Join-Path $home_ 'uninstall.exe') '/S' -Wait
# The uninstaller goes on from a copy of itself, so this is not over when it returns.
$until = (Get-Date).AddSeconds(30)
while ((Test-Path (Join-Path $home_ 'lumindeck.exe')) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 500 }
if (Test-Path (Join-Path $home_ 'lumindeck.exe')) { throw 'The app is still there after uninstalling' }
if (Test-Path $entry) { throw 'Windows still lists the app' }
if (-not (Test-Path $library)) { throw 'Uninstalling took the library away' }
"$name $version installs, starts, closes and uninstalls, and the library stays."
