[CmdletBinding(SupportsShouldProcess=$true)]
param(
  [Parameter(Mandatory=$true)]
  [ValidatePattern('^[a-p]{32}$')]
  [string]$ExtensionId,
  [ValidateSet('Brave','Chrome','Edge')]
  [string]$Browser='Brave'
)
$ErrorActionPreference='Stop'
$root=(Get-Item -LiteralPath $PSScriptRoot).FullName
$payload=Join-Path $root 'ViewDesktop'
$exe=Join-Path $payload 'ViewDesktop.exe'
$manifest=Join-Path $payload 'view-native.json'
$extension=Get-Content -LiteralPath (Join-Path $root 'extension\manifest.json') -Raw | ConvertFrom-Json
if($extension.name -cne 'View' -or $extension.version -cne '0.2.5'){throw 'This installer requires the original View 0.2.5 package.'}
foreach($n in @('ViewDesktop.exe','WebView2Loader.dll','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','player\player.html','player\player.css','player\player.js')){
  $f=Join-Path $payload $n
  if(!(Test-Path -LiteralPath $f -PathType Leaf)){throw "Missing View Desktop asset: $n"}
  if((Get-Item -LiteralPath $f).Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected link: $n"}
}
if((Get-Item -LiteralPath $payload).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link: ViewDesktop'}
if((Test-Path -LiteralPath $manifest) -and ((Get-Item -LiteralPath $manifest).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected link: manifest'}
$subkey=switch($Browser){
  'Edge' {'Software\Microsoft\Edge\NativeMessagingHosts\io.uvi0n.view'}
  'Chrome' {'Software\Google\Chrome\NativeMessagingHosts\io.uvi0n.view'}
  'Brave' {'Software\Google\Chrome\NativeMessagingHosts\io.uvi0n.view'}
}
# Brave and Chrome share the Chromium fallback key. Preserve any existing
# native View origins that point to this host name so neither browser is broken.
$origins=@("chrome-extension://$ExtensionId/")
$old=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($subkey)
if($old){
  try{
    $previous=[string]$old.GetValue('')
    if($previous -and (Test-Path -LiteralPath $previous -PathType Leaf)){
      $oldManifest=Get-Content -LiteralPath $previous -Raw | ConvertFrom-Json
      if($oldManifest.name -cne 'io.uvi0n.view' -or $oldManifest.type -cne 'stdio'){throw 'Existing registration does not belong to View.'}
      foreach($origin in $oldManifest.allowed_origins){if($origin -cmatch '^chrome-extension://[a-p]{32}/$'){$origins+=$origin}}
    }
  }finally{$old.Dispose()}
}
if($PSCmdlet.ShouldProcess("$Browser ($ExtensionId)",'Register View Desktop for the current Windows user')){
  $body=[ordered]@{
    name='io.uvi0n.view'
    description='View Desktop for Windows'
    path=$exe
    type='stdio'
    allowed_origins=@($origins | Select-Object -Unique)
  } | ConvertTo-Json
  [IO.File]::WriteAllText($manifest,$body,[Text.UTF8Encoding]::new($false))
  $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($subkey)
  try {
    $key.SetValue('', $manifest, [Microsoft.Win32.RegistryValueKind]::String)
    if([string]$key.GetValue('') -cne $manifest){throw 'View registration readback failed.'}
  }finally{$key.Dispose()}
  Write-Output 'View Desktop registered. Reload View in the browser, then open a video.'
}
