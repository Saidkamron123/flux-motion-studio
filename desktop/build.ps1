# Builds FluxMotionStudio.exe and TGS-Editor.exe into the repo dist folder
# Uses the C# compiler that ships with Windows (.NET Framework 4.x) + the WebView2 SDK. Run fetch-deps.ps1 once first.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
$deps = Join-Path $here 'deps'
$wv   = Join-Path $deps 'webview2'
$libs = Join-Path $deps 'libs'
$obj  = Join-Path $here 'obj'
$dist = Join-Path $root 'dist'
$csc  = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force $obj, $dist | Out-Null
Add-Type -AssemblyName System.Drawing

# ---------- icon (PNG inside .ico) ----------
function New-AppIcon([string]$path, [string]$c1, [string]$c2, [string]$glyph) {
  $bmp = New-Object System.Drawing.Bitmap 256, 256
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  $rect = New-Object System.Drawing.Rectangle 8, 8, 240, 240
  $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.ColorTranslator]::FromHtml($c1)), ([System.Drawing.ColorTranslator]::FromHtml($c2)), 45
  $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 56; $gp.AddArc(8,8,$r,$r,180,90); $gp.AddArc(248-$r,8,$r,$r,270,90); $gp.AddArc(248-$r,248-$r,$r,$r,0,90); $gp.AddArc(8,248-$r,$r,$r,90,90); $gp.CloseFigure()
  $g.FillPath($br, $gp)
  $f = New-Object System.Drawing.Font 'Segoe UI Symbol', 120, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
  $g.DrawString($glyph, $f, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF 0, 4, 256, 256), $sf)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $png = $ms.ToArray()
  $out = New-Object System.IO.MemoryStream; $w = New-Object System.IO.BinaryWriter $out
  $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1)
  $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png.Length); $w.Write([uint32]22)
  $w.Write($png); $w.Flush(); [System.IO.File]::WriteAllBytes($path, $out.ToArray())
}

# ---------- local copies of the CDN libraries (works offline) ----------
$cdn = @{
  'https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie.min.js' = 'lottie.min.js'
  'https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/build/mp4-muxer.js'          = 'mp4-muxer.js'
  'https://cdn.jsdelivr.net/npm/webm-muxer@5.0.3/build/webm-muxer.js'        = 'webm-muxer.js'
  'https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.min.js'      = 'opentype.min.js'
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'    = 'tesseract.min.js'
  'https://cdn.jsdelivr.net/gh/googlefonts/roboto@main/src/hinted/Roboto-Bold.ttf' = 'Roboto-Bold.ttf'
}

function Build-App([string]$define, [string]$page, [string]$exe, [string[]]$files, [string]$c1, [string]$c2, [string]$glyph) {
  $www = Join-Path $obj $define; New-Item -ItemType Directory -Force $www | Out-Null
  $html = [System.IO.File]::ReadAllText((Join-Path (Join-Path $root 'apps') $page), [System.Text.Encoding]::UTF8)
  foreach ($k in $cdn.Keys) { $html = $html.Replace($k, $cdn[$k]) }
  [System.IO.File]::WriteAllText((Join-Path $www $page), $html, (New-Object System.Text.UTF8Encoding $false))
  $res = @("/resource:$(Join-Path $www $page),www.$page")
  foreach ($f in $files) { $res += "/resource:$(Join-Path $libs $f),www.$f" }
  $res += "/resource:$(Join-Path $wv 'lib\net462\Microsoft.Web.WebView2.Core.dll'),lib.Microsoft.Web.WebView2.Core.dll"
  $res += "/resource:$(Join-Path $wv 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'),lib.Microsoft.Web.WebView2.WinForms.dll"
  $res += "/resource:$(Join-Path $wv 'runtimes\win-x64\native\WebView2Loader.dll'),native.WebView2Loader.dll"
  $ico = Join-Path $obj "$define.ico"; New-AppIcon $ico $c1 $c2 $glyph
  $args = @('/nologo','/target:winexe','/optimize+','/platform:x64',"/define:$define",
    "/out:$(Join-Path $dist $exe)", "/win32icon:$ico", "/win32manifest:$(Join-Path $here 'app.manifest')",
    '/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
    "/r:$(Join-Path $wv 'lib\net462\Microsoft.Web.WebView2.Core.dll')",
    "/r:$(Join-Path $wv 'lib\net462\Microsoft.Web.WebView2.WinForms.dll')") + $res + @((Join-Path $here 'Program.cs'))
  & $csc @args
  if ($LASTEXITCODE -ne 0) { throw "csc failed for $exe" }
  "{0}  {1:N1} MB" -f $exe, ((Get-Item (Join-Path $dist $exe)).Length / 1MB)
}

Build-App 'FLUX' 'Flux-Motion-Studio.html' 'FluxMotionStudio.exe' @('lottie.min.js','mp4-muxer.js','webm-muxer.js') '#4f8cff' '#9a3dff' ([string][char]0x25C6)
Build-App 'TGS'  'TGS-Editor.html'         'TGS-Editor.exe'       @('lottie.min.js','opentype.min.js','tesseract.min.js','Roboto-Bold.ttf') '#29b6f6' '#ff3d7f' 'T'
