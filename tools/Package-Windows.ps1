param([string]$Out)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if(!$Out){$Out=Join-Path $root 'out\release-0.2.5'}
$Out=[IO.Path]::GetFullPath($Out)
if(Test-Path -LiteralPath $Out){throw 'Use a new empty output path.'}
New-Item -ItemType Directory -Path $Out | Out-Null
$payload=Join-Path $Out 'package'
New-Item -ItemType Directory -Path $payload | Out-Null
& (Join-Path $root 'native\build.ps1') -OutputPath (Join-Path $payload 'ViewDesktop')
Copy-Item -LiteralPath (Join-Path $root 'extension') -Destination $payload -Recurse
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Install-ViewDesktop.ps1') -Destination $payload
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'WINDOWS.md') -Destination (Join-Path $payload 'README.md')
Compress-Archive -Path "$payload\*" -DestinationPath (Join-Path $Out 'View-Desktop-Windows.zip')
Compress-Archive -LiteralPath (Join-Path $payload 'extension') -DestinationPath (Join-Path $Out 'View-Chrome-Edge.zip')
Get-ChildItem -LiteralPath $Out -Filter '*.zip' | Get-FileHash
