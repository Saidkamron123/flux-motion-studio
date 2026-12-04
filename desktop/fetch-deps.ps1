# Downloads the build dependencies into desktop\deps:
#  - Microsoft.Web.WebView2 SDK (NuGet) for the Windows shell
#  - JavaScript libraries bundled into the .exe so the apps work offline
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$deps = Join-Path $here 'deps'
New-Item -ItemType Directory -Force (Join-Path $deps 'webview2'), (Join-Path $deps 'libs') | Out-Null

$idx = Invoke-RestMethod 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/index.json'
$v = ($idx.versions | Where-Object { $_ -notmatch '-' })[-1]
Write-Host "WebView2 SDK $v"
$zip = Join-Path $deps 'webview2.zip'
Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$v/microsoft.web.webview2.$v.nupkg" -OutFile $zip -UseBasicParsing
Expand-Archive $zip (Join-Path $deps 'webview2') -Force

$libs = @{
  'lottie.min.js'    = 'https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie.min.js'
  'mp4-muxer.js'     = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/build/mp4-muxer.js'
  'webm-muxer.js'    = 'https://cdn.jsdelivr.net/npm/webm-muxer@5.0.3/build/webm-muxer.js'
  'opentype.min.js'  = 'https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.min.js'
  'tesseract.min.js' = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
  'Roboto-Bold.ttf'  = 'https://cdn.jsdelivr.net/gh/googlefonts/roboto@main/src/hinted/Roboto-Bold.ttf'
}
foreach ($k in $libs.Keys) { Invoke-WebRequest $libs[$k] -OutFile (Join-Path $deps "libs\$k") -UseBasicParsing; Write-Host "  $k" }
Write-Host 'Done. Now run build.ps1'
