[CmdletBinding()]
param([string]$OutputPath)
$ErrorActionPreference='Stop'
if(!$OutputPath){$OutputPath=Join-Path $PSScriptRoot 'out\win-x64'}
$OutputPath=[IO.Path]::GetFullPath($OutputPath)
$dep=Join-Path $PSScriptRoot 'out\dependency'
New-Item -ItemType Directory -Force $dep,$OutputPath | Out-Null
$version='1.0.3537.50'
$file=Join-Path $dep 'webview2.nupkg'
$url="https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
if(!(Test-Path -LiteralPath $file)){
  curl.exe -fsS --connect-timeout 8 --max-time 60 "$url" -o "$file"
  if($LASTEXITCODE){throw 'Could not download official WebView2 SDK'}
}
$hash='5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA'
if((Get-FileHash -LiteralPath $file).Hash -cne $hash){throw 'WebView2 SDK checksum did not match'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[IO.Compression.ZipFile]::OpenRead($file)
try{
  foreach($asset in @(
    'lib/net462/Microsoft.Web.WebView2.Core.dll',
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
    'runtimes/win-x64/native/WebView2Loader.dll')){
     $entry=$z.GetEntry($asset)
     if(!$entry){throw "Missing WebView2 SDK file: $asset"}
     [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $OutputPath ([IO.Path]::GetFileName($asset))),$true)
  }
}finally{$z.Dispose()}
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$flags=@('/nologo','/utf8output','/optimize+','/warn:4','/platform:x64','/target:winexe',"/out:$OutputPath\ViewDesktop.exe",
  "/win32manifest:$PSScriptRoot\ViewDesktop.manifest","/win32icon:$PSScriptRoot\View.ico")
$refs=@('System.dll','System.Core.dll','System.Windows.Forms.dll','System.Drawing.dll','System.Web.Extensions.dll',
  (Join-Path $OutputPath 'Microsoft.Web.WebView2.Core.dll'),(Join-Path $OutputPath 'Microsoft.Web.WebView2.WinForms.dll'))
& $csc @flags ($refs | ForEach-Object { "/reference:$_" }) (Join-Path $PSScriptRoot 'Program.cs')
if($LASTEXITCODE){throw 'View Desktop compilation failed'}
$player=Join-Path $OutputPath 'player'
New-Item -ItemType Directory -Force $player|Out-Null
foreach($name in 'player.html','player.css','player.js'){
  $asset=Join-Path $PSScriptRoot $name
  if(!(Test-Path -LiteralPath $asset)){ $asset=Join-Path (Join-Path $PSScriptRoot 'player') $name }
  if(Test-Path -LiteralPath $asset){Copy-Item -LiteralPath $asset -Destination (Join-Path $player $name) -Force}
  else {Write-Warning "Player asset is not ready: $name"}
}
Get-FileHash -LiteralPath (Join-Path $OutputPath 'ViewDesktop.exe')
